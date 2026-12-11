import { generateKeyPairSync } from 'crypto';

import jwt, { JwtPayload } from 'jsonwebtoken';

import { clearLoggerCache } from '../logger';
import { Opts } from '../types/opts';

import {
  clearPostgrestJwtCache,
  decodeToken,
  getTokenFromHeader,
  getRolesFromToken,
  getPostgrestJwt,
  getPublicKeycloakRealmUrl,
  harmonizePublicKey
} from './keycloak';

vi.mock('jsonwebtoken');

describe('Keycloak', () => {

  const fetchMock = vi.fn();
  global.fetch = fetchMock;

  const opts: Opts = {
    KC_AUTH_SERVER_URL: 'http://foo/auth',
    KC_PUBLIC_URL: 'https://public.foo/auth',
    KC_REALM: 'foo',
    KC_PUBLIC_KEY: 'foo',
    KC_CLIENT_APP_ID: 'foo',
  } as Opts;

  beforeEach(() => {
    fetchMock.mockClear();
  });

  describe('harmonizePublicKey', () => {
    const prefix = '-----BEGIN PUBLIC KEY-----';
    const suffix = '-----END PUBLIC KEY-----';
    const jwk = 'foo';
    const pem = `${prefix}\nfoo\n${suffix}`;

    it('returns the public key if it is already in PEM format', () => {
      const harmonizedPk = harmonizePublicKey(pem);
      expect(harmonizedPk).toBe(pem);
    });
    it('returns the public key in PEM format if it is in JWK format', () => {
      const harmonizedPk = harmonizePublicKey(jwk);
      expect(harmonizedPk).toBe(pem);
    });
    it('returns undefined if the public key is not present', () => {
      const harmonizedPk = harmonizePublicKey(undefined);
      expect(harmonizedPk).toBeUndefined();
    });
  });

  describe('decodeToken', () => {
    it('returns the decoded token if token is valid', () => {
      const token = 'foo';
      const decodedTokenMock = { foo: 'bar'};
      const verifyMock = vi.fn();
      jwt.verify = verifyMock;
      verifyMock.mockReturnValue(decodedTokenMock);
      const decodedToken = decodeToken(token, opts);
      expect(decodedToken).toEqual(decodedTokenMock);
    });
    it('returns undefined if token is not present', () => {
      const decodedToken = decodeToken(undefined, opts);
      expect(decodedToken).toBeUndefined();
    });
    it('returns undefined if token is invalid', () => {
      const token = 'foo';
      const verifyMock = vi.fn(() => (new Error() as any));
      jwt.verify = verifyMock;
      const decodedToken = decodeToken(token, opts);
      expect(decodedToken).toBeUndefined();
    });
    it.each(['not-a-number', 1e100])('does not throw when an unverified exp claim is %s', (exp) => {
      const env = process.env;
      process.env = { ...env, LOG_LEVEL: 'debug' };
      const lines: string[] = [];
      vi.spyOn(console, 'log').mockImplementation((line: string) => {
        lines.push(line);
      });
      jwt.verify = vi.fn(() => {
        throw new Error('invalid token');
      });
      jwt.decode = vi.fn().mockReturnValue({ exp });
      clearLoggerCache();

      try {
        expect(decodeToken('foo', opts)).toBeUndefined();
      } finally {
        process.env = env;
        vi.restoreAllMocks();
      }

      expect(lines.join('\n')).not.toContain('(expires');
    });
    it('verifies the issuer against the public keycloak url, not the internal one', () => {
      const verifyMock = vi.fn();
      jwt.verify = verifyMock;
      decodeToken('foo', opts);
      expect(verifyMock).toHaveBeenCalledWith('foo', opts.KC_PUBLIC_KEY, {
        issuer: 'https://public.foo/auth/realms/foo',
        algorithms: ['RS256']
      });
    });

    describe('with real tokens', () => {
      const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
      const realOpts: Opts = {
        ...opts,
        KC_PUBLIC_KEY: publicKey.export({ type: 'spki', format: 'pem' }).toString()
      };
      // untyped like jest.requireActual before: the tests also sign with invalid algorithms and expiries
      let realJwt: any;
      beforeAll(async () => {
        realJwt = await vi.importActual('jsonwebtoken');
      });
      const signToken = (iss: string, algorithm = 'RS256', expiresIn: number | string = '5m') => realJwt.sign(
        // eslint-disable-next-line camelcase
        { resource_access: { foo: { roles: ['editor'] } } },
        privateKey,
        { algorithm, issuer: iss, expiresIn }
      );

      beforeEach(() => {
        jwt.verify = realJwt.verify;
      });

      it('accepts a token issued by the public keycloak url', () => {
        const decodedToken = decodeToken(signToken('https://public.foo/auth/realms/foo'), realOpts);
        expect(getRolesFromToken(decodedToken, realOpts)).toEqual(['editor']);
      });
      it('rejects a token issued by the internal keycloak url', () => {
        const decodedToken = decodeToken(signToken('http://foo/auth/realms/foo'), realOpts);
        expect(decodedToken).toBeUndefined();
      });
      it('rejects a token signed with another algorithm than RS256', () => {
        const decodedToken = decodeToken(signToken('https://public.foo/auth/realms/foo', 'PS256'), realOpts);
        expect(decodedToken).toBeUndefined();
      });
      it('rejects an expired token', () => {
        const decodedToken = decodeToken(signToken('https://public.foo/auth/realms/foo', 'RS256', -10), realOpts);
        expect(decodedToken).toBeUndefined();
      });
      it('logs the reason and the expected and actual issuer on debug level', () => {
        jwt.decode = realJwt.decode;
        // replaced as a whole, assigning undefined to an env var would set the string "undefined"
        const env = process.env;
        process.env = { ...env, LOG_LEVEL: 'debug' };
        const lines: string[] = [];
        vi.spyOn(console, 'log').mockImplementation((line: string) => {
          lines.push(line);
        });
        clearLoggerCache();

        try {
          decodeToken(signToken('http://foo/auth/realms/foo'), realOpts);
        } finally {
          process.env = env;
          vi.restoreAllMocks();
        }

        const output = lines.join('\n');
        expect(output).toContain('jwt issuer invalid. expected: https://public.foo/auth/realms/foo');
        expect(output).toContain('"iss":"http://foo/auth/realms/foo"');
      });
    });
  });

  describe('getPublicKeycloakRealmUrl', () => {
    it('builds the realm url from KC_PUBLIC_URL', () => {
      expect(getPublicKeycloakRealmUrl(opts)).toBe('https://public.foo/auth/realms/foo');
    });
    it('handles a trailing slash in KC_PUBLIC_URL', () => {
      const realmUrl = getPublicKeycloakRealmUrl({ ...opts, KC_PUBLIC_URL: 'https://public.foo/auth/' });
      expect(realmUrl).toBe('https://public.foo/auth/realms/foo');
    });
  });
  describe('getTokenFromHeader', () => {
    it('returns the token from the authorization header', () => {
      const authorization = 'Bearer foo';
      const token = getTokenFromHeader(authorization);
      expect(token).toBe('foo');
    });
    it('returns undefined if the authorization header is not present', () => {
      const token = getTokenFromHeader(undefined);
      expect(token).toBeUndefined();
    });
    it('returns undefined if the authorization header is not a bearer token', () => {
      const authorization = 'Foo foo';
      const token = getTokenFromHeader(authorization);
      expect(token).toBeUndefined();
    });
    it('does not log the value of an unsupported authorization scheme', () => {
      const env = process.env;
      process.env = { ...env, LOG_LEVEL: 'debug' };
      const authorization = 'untrusted-secret-value';
      const lines: string[] = [];
      vi.spyOn(console, 'log').mockImplementation((line: string) => {
        lines.push(line);
      });
      clearLoggerCache();

      try {
        expect(getTokenFromHeader(authorization)).toBeUndefined();
      } finally {
        process.env = env;
        vi.restoreAllMocks();
      }

      expect(lines.join('\n')).not.toContain(authorization);
    });
  });
  describe('getRolesFromToken', () => {
    it('returns the roles from the decoded token', () => {
      const decodedToken = {
        // eslint-disable-next-line camelcase
        resource_access: {
          foo: {
            roles: ['foo', 'bar']
          }
        }
      } as JwtPayload;
      const roles = getRolesFromToken(decodedToken, opts);
      expect(roles).toEqual(['foo', 'bar']);
    });
    it('returns empty array if the roles are not present', () => {
      const decodedToken = {} as JwtPayload;
      const roles = getRolesFromToken(decodedToken, opts);
      expect(roles).toEqual([]);
    });
  });
  describe('getPostgrestJwt', () => {
    const tokenResponse = (token: string, expiresIn?: number) => ({
      ok: true,
      // eslint-disable-next-line camelcase
      json: async () => ({ access_token: token, expires_in: expiresIn })
    });

    beforeEach(() => {
      clearPostgrestJwtCache();
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('caches the token until shortly before it expires', async () => {
      const now = 1_000_000;
      const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(now);
      fetchMock.mockResolvedValueOnce(tokenResponse('first', 60)).mockResolvedValueOnce(tokenResponse('second', 60));

      expect(await getPostgrestJwt(opts)).toBe('first');
      nowSpy.mockReturnValue(now + 29_000);
      expect(await getPostgrestJwt(opts)).toBe('first');
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // 60s lifetime minus 30s margin
      nowSpy.mockReturnValue(now + 30_000);
      expect(await getPostgrestJwt(opts)).toBe('second');
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('does not cache tokens without expiry', async () => {
      fetchMock.mockResolvedValue(tokenResponse('foo'));

      await getPostgrestJwt(opts);
      await getPostgrestJwt(opts);

      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('does not cache failed token requests', async () => {
      fetchMock
        .mockResolvedValueOnce({ ok: false, status: 401, text: async () => '{"error":"unauthorized_client"}' })
        .mockResolvedValueOnce(tokenResponse('foo', 60));

      expect(await getPostgrestJwt(opts)).toBeUndefined();
      expect(await getPostgrestJwt(opts)).toBe('foo');
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('caches tokens per client', async () => {
      fetchMock.mockResolvedValueOnce(tokenResponse('a', 60)).mockResolvedValueOnce(tokenResponse('b', 60));

      expect(await getPostgrestJwt({ ...opts, POSTGREST_JWT_CLIENT_ID: 'a' })).toBe('a');
      expect(await getPostgrestJwt({ ...opts, POSTGREST_JWT_CLIENT_ID: 'b' })).toBe('b');
    });

    it('returns the token used for authenticating with postgrest', async () => {
      const mockData = {
        // eslint-disable-next-line camelcase
        access_token: 'foo'
      };
      fetchMock.mockReturnValue({
        success: true,
        status: 200,
        ok: true,
        json: () => new Promise((resolve) => resolve(mockData))
      });

      const postgrestJwt = await getPostgrestJwt(opts);
      expect(postgrestJwt).toBe(mockData.access_token);
    });
    it('returns undefined if the token request fails', async () => {
      fetchMock.mockReturnValue({ ok: false, status: 401, text: async () => '{"error":"unauthorized_client"}' });

      expect(await getPostgrestJwt(opts)).toBeUndefined();
    });
    it('decodes the token without verification for logging if log level is debug', async () => {
      const decodeMock = vi.fn().mockReturnValue({});
      jwt.decode = decodeMock;
      fetchMock.mockReturnValue({
        ok: true,
        // eslint-disable-next-line camelcase
        json: async () => ({ access_token: 'foo' })
      });
      const env = process.env;
      process.env = { ...env, LOG_LEVEL: 'debug' };
      vi.spyOn(console, 'log').mockImplementation(() => undefined);

      try {
        const postgrestJwt = await getPostgrestJwt(opts);

        expect(decodeMock).toHaveBeenCalledWith('foo');
        expect(postgrestJwt).toBe('foo');
      } finally {
        process.env = env;
        vi.restoreAllMocks();
      }
    });
    it('does not decode the token if log level is not debug', async () => {
      const decodeMock = vi.fn();
      jwt.decode = decodeMock;
      fetchMock.mockReturnValue({
        ok: true,
        // eslint-disable-next-line camelcase
        json: async () => ({ access_token: 'foo' })
      });
      const env = process.env;
      process.env = { ...env, LOG_LEVEL: 'info' };

      try {
        expect(await getPostgrestJwt(opts)).toBe('foo');
        expect(decodeMock).not.toHaveBeenCalled();
      } finally {
        process.env = env;
      }
    });
    it('logs the response of a failed token request truncated', async () => {
      const html = '<html><body>502 Bad Gateway</body></html>' + ' '.repeat(5000);
      fetchMock.mockResolvedValue({ ok: false, status: 502, text: async () => html });
      const lines: string[] = [];
      vi.spyOn(console, 'log').mockImplementation((line: string) => {
        lines.push(line);
      });
      clearLoggerCache();

      try {
        expect(await getPostgrestJwt(opts)).toBeUndefined();
      } finally {
        vi.restoreAllMocks();
      }

      const errorLines = lines.filter(line => line.includes(' ERROR: '));
      expect(errorLines).toHaveLength(1);
      expect(errorLines[0]).toContain('Status: 502. Response: <html><body>502 Bad Gateway</body></html>');
      expect(errorLines[0]).toContain(`… (${html.length} chars)`);
      expect(errorLines[0].length).toBeLessThan(500);
    });
    it('rethrows network errors', async () => {
      const error = new Error('fetch failed', { cause: new Error('getaddrinfo ENOTFOUND keycloak') });
      fetchMock.mockRejectedValue(error);
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      vi.spyOn(console, 'log').mockImplementation(() => undefined);

      try {
        await expect(getPostgrestJwt(opts)).rejects.toBe(error);
      } finally {
        errorSpy.mockRestore();
        vi.restoreAllMocks();
      }
    });
  });
});
