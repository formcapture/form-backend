import Keycloak from 'keycloak-js';

import Logger from '@terrestris/base-util/dist/Logger';

import { getEmbedToken } from '../singletons/keycloak';

export const authenticatedFetch = async (url: string, opts: Record<string, any>, keycloak?: Keycloak) => {
  if (keycloak) {
    try {
      await keycloak.updateToken();
    } catch (e) {
      Logger.error(`Failed to update token: ${e}`);
    }
  }
  const headers = opts.headers || {};
  const token = keycloak?.token ?? getEmbedToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return fetch(url, {
    ...opts,
    headers
  });
};
