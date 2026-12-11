import { cleanup, render, screen, waitFor } from '@testing-library/react';
import Keycloak, { KeycloakConfig } from 'keycloak-js';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, Mock, vi } from 'vitest';

import Logger from '@terrestris/base-util/dist/Logger';

import App, { FormConfiguration } from './App';
import i18n from './i18n/i18nTest';
import { getEmbedToken, setEmbedToken, setKeycloakInst } from './singletons/keycloak';
import { authenticatedFetch } from './util/authenticatedFetch';

let mockKeycloak: any;

const { keycloakConstructorMock } = vi.hoisted(() => {
  return {
    keycloakConstructorMock: vi.fn(function keycloakConstructor() {
      return mockKeycloak;
    })
  };
});

vi.mock('./util/authenticatedFetch', () => ({
  authenticatedFetch: vi.fn()
}));

vi.mock('keycloak-js', () => ({
  default: keycloakConstructorMock,
}));

// Keep this mock at module top-level. vi.mock is hoisted anyway and this avoids
// confusion about execution order.
vi.mock('@json-editor/json-editor', () => {
  function JSONEditorMock() {
    return {
      setValue: vi.fn(),
      on: vi.fn().mockImplementation((event, callback) => {
        if (event === 'ready') {
          callback();
        }
      }),
      getValue: vi.fn(() => mockData.config)
    };
  }

  return {
    JSONEditor: JSONEditorMock,
  };
});

const mockData: FormConfiguration = {
  config: {
    properties: {
      key: {},
      name: {},
      value: {},
      city: {
        enumSource: [{source: [{value: 'BN', title: 'Bonn'}]}],
      },
    },
    views: {
      table: true,
      item: true
    },
    type: 'object',
    refreshLayersIds: [],
    idColumn: 'id',
    editable: true,
    order: 'asc',
    orderBy: 'name'
  },
  data: {
    count: 1,
    data: [
      {key: 'Item 1', id: 2, name: 'Test-Object 1', value: 20, city: 'BN'},
    ]
  },
};

describe('App', () => {
  function createFetchResponse(data: any, status: number) {
    return new Response(JSON.stringify(data), {
      status,
      headers: {'Content-Type': 'application/json'},
    });
  }

  const mockKeycloakConfig: KeycloakConfig = {
    url: 'http://keycloak-server/auth',
    realm: 'myrealm',
    clientId: 'myapp',
  };

  const mockFetch = vi.fn(() => Promise.resolve(new Response(JSON.stringify(mockKeycloakConfig), {status: 200})));

  beforeEach(() => {
    (globalThis.window as any).location = {
      href: 'http://localhost?formId=abc&itemId=123',
      origin: 'http://localhost?formId=abc&itemId=123',
      search: '?formId=123&itemId=456&prev=view',
      assign: vi.fn(),
      replace: vi.fn(),
      reload: vi.fn(),
      toString: vi.fn().mockReturnValue(''),
    } as unknown as Location;

    mockKeycloak = {
      init: vi.fn().mockResolvedValue(true),
      token: 'mock-token' as string | null,
      authenticated: true,
    };

    globalThis.fetch = mockFetch;
    (authenticatedFetch as Mock).mockImplementation(() => Promise.resolve(
      createFetchResponse(mockData, 200)
    ));

    setKeycloakInst(undefined as unknown as Keycloak);
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('is defined', () => {
    expect(App).not.toBeNull();
  });

  it('renders loading message initially', () => {
    render(<App />);
    expect(screen.getByText('Seite wird geladen…')).not.toBeNull();
  });

  it('renders error message when formId is missing', async () => {
    delete (globalThis as any).window.location;
    (globalThis as any).window.location = new URL('http://localhost?itemId=123');

    render(
      <I18nextProvider i18n={i18n}>
        <App />
      </I18nextProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Hoppla, da ist etwas schiefgelaufen!')).not.toBeNull();
    });
  });

  it('initializes Keycloack and renders TableView when formId is present but itemId is missing', async () => {
    delete (globalThis as any).window.location;
    (globalThis as any).window.location = new URL('http://localhost?view=table&formId=abc',);

    render(<App />);

    await waitFor(() => {
      const loadingText = screen.queryByText('Seite wird geladen…');
      expect(mockFetch).toHaveBeenCalledOnce();
      expect(loadingText).toBeNull();
    }, {timeout: 1000});
  });

  it('handles Keycloak initialization errors', async () => {
    delete (globalThis as any).window.location;
    (globalThis as any).window.location = new URL('http://localhost?formId=abc&itemId=123');

    const loggerMock = vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
    (mockKeycloak.init as Mock).mockRejectedValueOnce(new Error('Initialization failed'));

    const localMockFetch = vi.fn(
      () => Promise.resolve(new Response(JSON.stringify(mockKeycloakConfig), {status: 200}))
    );
    globalThis.fetch = localMockFetch;

    (authenticatedFetch as Mock).mockResolvedValue(createFetchResponse(mockData, 200));

    render(<App />);

    await waitFor(() => {
      expect(localMockFetch).toHaveBeenCalled();
      expect(Keycloak).toHaveBeenCalled();
      expect(loggerMock).toHaveBeenCalledWith('Failed to initialize keycloak', new Error('Initialization failed'));
    });
    loggerMock.mockRestore();
  });

  it('should return immediately if keycloak is already set', async () => {
    const {rerender} = render(<App />);
    await waitFor(() => {
      expect(screen.queryByText('Seite wird geladen…')).toBeNull();
    }, {timeout: 400});

    mockKeycloak.init.mockClear();
    mockKeycloak.token = 'new-token';

    rerender(<App />);

    expect(Keycloak).toHaveBeenCalledOnce();
    expect(mockKeycloak.init).not.toHaveBeenCalled();
  });

  it('throws error when data can not be fetched', async () => {
    delete (globalThis as any).window.location;
    (globalThis as any).window.location = new URL('http://localhost?formId=abc&itemId=123');
    const loggerMock = vi.spyOn(Logger, 'error').mockImplementation(() => undefined);

    (authenticatedFetch as Mock).mockResolvedValue(createFetchResponse(mockData, 500));

    render(<App />);

    await waitFor(() => {
      expect(screen.queryByText('Seite wird geladen…')).not.toBeNull();
    }, {timeout: 400});

    expect(loggerMock).toHaveBeenCalled();
    expect(loggerMock).toHaveBeenCalledWith(
      expect.any(String), expect.any(Error)
    );

    loggerMock.mockRestore();
  });

  it('throws error when keycloak config can not be fetched', async () => {
    delete (globalThis as any).window.location;
    (globalThis as any).window.location = new URL('http://localhost?formId=abc&itemId=123');
    const loggerError = vi.spyOn(Logger, 'error').mockImplementation(() => undefined);

    globalThis.fetch = vi.fn(
      () => Promise.resolve(new Response(JSON.stringify(mockKeycloakConfig), {status: 500}))
    );

    render(<App />);

    await waitFor(() => {
      expect(screen.queryByText('Seite wird geladen…')).not.toBeNull();
    }, {timeout: 400});

    expect(loggerError).toHaveBeenCalled();
    expect(loggerError).toHaveBeenCalledWith(
      expect.any(String), expect.any(Error)
    );

    loggerError.mockRestore();
  });

  it('redirects to login page without token', async () => {
    delete (globalThis as any).window.location;
    (globalThis as any).window.location = new URL('http://localhost?view=item&formId=abc&itemId=123');
    mockKeycloak.token = null;
    globalThis.fetch = vi.fn(
      () => Promise.resolve(new Response(JSON.stringify(mockKeycloakConfig), {status: 200}))
    );
    (authenticatedFetch as Mock).mockResolvedValue(createFetchResponse(mockData, 401));

    render(<App />);

    await waitFor(() => {
      // Keycloak redirect is in progress — the loading page must stay visible
      // so the user never sees a blank screen or an error page.
      expect(screen.getByText('Seite wird geladen…')).not.toBeNull();
    }, {timeout: 400});

    // No error page should be rendered — the 401 is not a permission error,
    // it just means the user is not logged in yet.
    expect(screen.queryByRole('alert')).toBeNull();

    // Keycloak should have been initialised with login-required to trigger the redirect.
    expect(mockKeycloak.init).toHaveBeenCalledWith(
      expect.objectContaining({ onLoad: 'login-required' })
    );
  });

  it('shows error if unauthorized with token', async () => {
    delete (globalThis as any).window.location;
    (globalThis as any).window.location = new URL('http://localhost?formId=abc&itemId=123');
    globalThis.fetch = vi.fn(
      () => Promise.resolve(new Response(JSON.stringify(mockKeycloakConfig), {status: 200}))
    );
    (authenticatedFetch as Mock).mockResolvedValue(createFetchResponse(mockData, 401));

    render(<App />);

    await waitFor(() => {
      expect(screen.queryByText('Seite wird geladen…')).toBeNull();
      expect(screen.getByText('Hoppla, da ist etwas schiefgelaufen!')).not.toBeNull();
    }, {timeout: 400});
  });

  it('keeps keycloak and stores the token of the embedding portal as fallback', async () => {
    mockKeycloak.token = null;
    mockKeycloak.authenticated = false;
    delete (globalThis as any).window.location;
    (globalThis as any).window.location = new URL('http://localhost?view=item&formId=abc&itemId=123');
    const parent = {
      origin: 'http://localhost',
      postMessage: vi.fn(() => window.dispatchEvent(new MessageEvent('message', {
        data: { type: 'embedit/token', payload: { token: 'portal-token' } },
        origin: 'http://localhost'
      })))
    };
    const parentSpy = vi.spyOn(window, 'parent', 'get').mockReturnValue(parent as unknown as Window);

    try {
      render(<App />);

      await waitFor(() => {
        expect(screen.getByText('Speichern')).not.toBeNull();
      }, {timeout: 400});
      expect(getEmbedToken()).toBe('portal-token');
      expect(mockKeycloak.init).toHaveBeenCalled();
      expect(authenticatedFetch).toHaveBeenCalledWith(expect.any(String), expect.anything(), mockKeycloak);
    } finally {
      parentSpy.mockRestore();
      setEmbedToken(undefined);
    }
  });

  it('renderes content if authorized with token', async () => {
    delete (globalThis as any).window.location;
    (globalThis as any).window.location = new URL('http://localhost?view=item&formId=abc&itemId=123');

    render(<App />);

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalled();
      expect(screen.queryByText('Seite wird geladen…')).toBeNull();
      expect(screen.getByText('Speichern')).not.toBeNull();
    }, {timeout: 400});
  });

  it('takes the order URL parameter into account', async () => {
    delete (globalThis as any).window.location;
    (globalThis as any).window.location = new URL('http://localhost?view=table&formId=abc&order=asc');

    render(<App />);

    await waitFor(() => {
      const loadingText = screen.queryByText('Seite wird geladen…');
      expect(loadingText).toBeNull();
    }, {timeout: 400});
  });

  it('takes the orderBy URL parameter into account', async () => {
    delete (globalThis as any).window.location;
    (globalThis as any).window.location = new URL('http://localhost?view=table&formId=abc&orderBy=foo');

    render(<App />);

    await waitFor(() => {
      const loadingText = screen.queryByText('Seite wird geladen…');
      expect(loadingText).toBeNull();
    }, {timeout: 400});
  });
});
