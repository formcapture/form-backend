import React, { useEffect, useMemo, useState } from 'react';

import Keycloak, { KeycloakConfig } from 'keycloak-js';

import Logger from '@terrestris/base-util/dist/Logger';

import ErrorPage from './Component/ErrorPage/ErrorPage';
import ItemView from './Component/ItemView/ItemView';
import LoadingPage from './Component/LoadingPage/LoadingPage';
import TableView from './Component/TableView/TableView';
import ToastAlert from './Component/ToastAlert/ToastAlert';
import { TOAST_MESSAGE } from './constants/toastMessage';
import i18n, {
  initOpts
} from './i18n/i18n';
import { getEmbedToken, getKeycloakInst, setKeycloakInst } from './singletons/keycloak';
import api from './util/api';
import { requestEmbedToken } from './util/embedToken';
import { registerCustomEditors } from './util/registerEditors';
import { getFilterFromUrl, getOrderFromUrl } from './util/url';

import './App.css';

export interface EnumValue {
  title?: string;
  value?: string | number;
}

export interface EnumSource {
  source?: EnumValue[];
  title?: string;
  value?: string;
}

export interface FormItemProperty {
  type?: 'string';
  readonly?: boolean;
}

export interface FormItem {
  properties?: Record<string, FormItemProperty>;
  readOnly?: boolean;
  type?: 'object';
}

export type FormPropertyFormat = 'integer' | 'character varying' | 'table' | 'location' | 'double precision' |
  'geometry' | 'geometrySelection' | `geometry.(${string})` | `${string}.geometry` | `${string}.geometry(${string})`;

export interface FormProperty {
  format?: FormPropertyFormat;
  type?: 'integer' | 'string' | 'boolean' | 'array' | 'object' | 'number';
  description?: string;
  readOnly?: boolean;
  enumSource?: EnumSource[];
  items?: FormItem;
  properties?: FormItem['properties'];
  title?: string;
  media?: any;
}

export interface FormConfiguration {
  config: {
    title?: string;
    description?: string;
    editable: boolean;
    idColumn: string;
    properties: Record<string, FormProperty>;
    views: {
      table: boolean;
      item: boolean;
    };
    order: 'asc' | 'desc';
    orderBy: string;
    refreshLayersIds?: string[];
  };
  data: {
    count: number;
    data: Record<string, string | number | object>[];
  };
}

export type ItemId = number | string;

registerCustomEditors();

const checkLoginIframe = import.meta.env.MODE !== 'development';

const App: React.FC = () => {
  const view = new URLSearchParams(window.location.search).get('view');
  const formId = new URLSearchParams(window.location.search).get('formId');
  const itemId: ItemId | undefined = new URLSearchParams(window.location.search).get('itemId') ?? undefined;
  const previousView = new URLSearchParams(window.location.search).get('prev');
  const order = getOrderFromUrl(window.location.href);
  const orderBy = new URLSearchParams(window.location.search).get('orderBy');
  const {
    filterKey,
    filterOp,
    filterValue
  } = getFilterFromUrl(window.location.href);
  const message = new URLSearchParams(window.location.search).get('msg');

  const [data, setData] = useState(null);
  const [isLoading, setIsLoading] = useState(formId !== null);
  const [unauthorizedWithToken, setUnauthorizedWithToken] = useState(false);
  const [isRedirectingToLogin, setIsRedirectingToLogin] = useState(false);
  const [toastVisible, setToastVisible] = useState(!!message);
  const [toastMessageType, setToastMessageType] = useState<TOAST_MESSAGE>(message as TOAST_MESSAGE);
  const [statusCode, setStatusCode] = useState<number>(200);
  const [additionalMessage, setAdditionalMessage] = useState<string | undefined>('');
  const [errorInfo, setErrorInfo] = useState<any | undefined>(undefined); // TODO: type this properly

  const handleUnauthorized = async (keycloakConfig: KeycloakConfig, kc?: Keycloak) => {
    if (kc?.token || getEmbedToken()) {
      // User is authenticated but lacks permission (403-equivalent) → show error page
      setUnauthorizedWithToken(true);
      return;
    }
    // User is not logged in at all → redirect silently without showing an error page
    setIsRedirectingToLogin(true);
    await redirectToLogin(keycloakConfig);
  };

  const redirectToLogin = async (keycloakConfig: KeycloakConfig) => {
    const newKc = new Keycloak(keycloakConfig);
    try {
      // Will always redirect to login
      // since user is not authenticated.
      // Will force a reload afterwards so
      // we do not have to put this into state.
      await newKc.init({
        onLoad: 'login-required',
        checkLoginIframe
      });
    } catch (err) {
      Logger.error('Failed to initialize keycloak', err);
    }
  };

  const fetchData = async (kc?: Keycloak) => {
    if (formId === null) {
      Logger.error('Cannot fetch data. No formId provided');
      return;
    }

    try {
      let response;

      if (view === 'table') {
        response = await api.getForm(formId, filterKey, filterOp, filterValue, order, orderBy, kc);
      } else if (view === 'item' && itemId !== undefined) {
        response = await api.getFormItem(formId, itemId, kc);
      } else {
        response = await api.getEmptyForm(formId, kc);
      }
      const status = response.status;
      const json = await response.json();
      if (status === 401) {
        // Not authenticated — do not set statusCode here; caller will trigger
        // a Keycloak redirect and we do not want to flash an error page.
        return { error: status };
      }
      if (status >= 400) {
        // Authenticated but forbidden (403) or another server error
        setStatusCode(status);
        setAdditionalMessage(json.message);
        setErrorInfo(json.extra);
        Logger.error('An error occurred while fetching data, passing error to ErrorPage', new Error(json.message));
        return { error: status };
      }
      if (json.config === undefined) {
        throw new Error('Failed to fetch data');
      }
      return json;
    } catch (e) {
      Logger.error('Error while fetching data', e);
    }
  };

  const fetchKeycloakConfig = async () => {
    try {
      const response = await api.fetchKeycloakConfig();
      if (response.status !== 200) {
        throw new Error('Failed to fetch keycloak config');
      }
      return await response.json();
    } catch (e) {
      Logger.error('Error while fetching keycloak config', e);
    }
  };

  const initializeKeycloak = async (kcConfig: KeycloakConfig) => {
    const keycloak = getKeycloakInst();
    if (keycloak) {
      return;
    }

    const kc = new Keycloak(kcConfig);

    try {
      await kc.init({
        onLoad: 'check-sso',
        checkLoginIframe
      });
    } catch (err) {
      Logger.error('Failed to initialize keycloak', err);
    }
    return kc;
  };

  useEffect(() => {
    if (!formId) {
      return;
    }
    const initialize = async () => {

      // initialize i18n
      await i18n.init(initOpts);

      const start = Date.now();
      // the portal's token is only the fallback (see authenticatedFetch): keycloak's own token has the roles
      // of this client, the portal's is needed if check-sso finds no session (keycloak on another site)
      const [keycloakConfig] = await Promise.all([fetchKeycloakConfig(), requestEmbedToken()]);
      const kc = await initializeKeycloak(keycloakConfig);
      const fetchedData = await fetchData(kc);
      if (fetchedData && fetchedData.error === 401) {
        await handleUnauthorized(keycloakConfig, kc);
      }
      if (kc) {
        setKeycloakInst(kc);
      }
      setData(fetchedData);
      // ensure loading animation for at least 300ms
      const requestDuration = Date.now() - start;
      if (requestDuration > 300) {
        setIsLoading(false);
      } else {
        setTimeout(() => {
          setIsLoading(false);
        }, 300 - requestDuration);
      }
    };

    initialize();
  }, []);

  const isValidUrl = (view === 'table' && formId && !itemId) || (view === 'item' && formId);

  const shouldShowError = useMemo(() => {
    // Never show an error page while Keycloak is redirecting to login —
    // the user simply isn't authenticated yet.
    if (isRedirectingToLogin) {
      return false;
    }
    if (statusCode !== 200) {
      return true;
    }
    if (!isLoading && !isValidUrl) {
      return true;
    }
    return unauthorizedWithToken;
  }, [isLoading, isRedirectingToLogin, isValidUrl, statusCode, unauthorizedWithToken]);

  const showTableView = data && formId && view === 'table';
  const showItemView = view === 'item' && data && formId;

  if (shouldShowError) {
    return <ErrorPage statusCode={statusCode} errorInfo={errorInfo} />;
  }

  if (isLoading || isRedirectingToLogin) {
    return <LoadingPage />;
  }

  const onShowToast = (newMessage: TOAST_MESSAGE, aMsg?: string) => {
    setToastVisible(true);
    setToastMessageType(newMessage);
    setAdditionalMessage(aMsg);
  };

  const onHideToast = () => {
    setToastVisible(false);
  };

  return (
    <div>
      <ToastAlert
        additionalMessage={additionalMessage}
        messageType={toastMessageType}
        onClose={onHideToast}
        show={toastVisible}
      />
      {
        showTableView && (
          <TableView
            data={data}
            filter={
              {
                filterKey,
                filterOp,
                filterValue
              }
            }
            formId={formId}
            keycloak={getKeycloakInst()}
            order={order}
            orderBy={orderBy}
            showToast={onShowToast}
          />
        )
      }
      {
        showItemView && (
          <ItemView
            data={data}
            formId={formId}
            internalMap={true}
            itemId={itemId}
            keycloak={getKeycloakInst()}
            previousView={previousView}
            showToast={onShowToast}
          />
        )
      }
    </div>
  );
};

export default App;
