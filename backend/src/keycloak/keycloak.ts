import jwt, { JwtPayload, VerifyOptions } from 'jsonwebtoken';

import { getErrorCause, setupLogger, toLogString, truncate } from '../logger';
import { Opts } from '../types/opts';

const getRealmUrl = (baseUrl: string, realm: string) => {
  return `${baseUrl}${baseUrl.endsWith('/') ? '' : '/'}realms/${realm}`;
};

/** Realm URL for requests from the backend to Keycloak (may be an internal URL). */
const getKeycloakRealmUrl = (opts: Opts) => {
  return getRealmUrl(opts.KC_AUTH_SERVER_URL, opts.KC_REALM);
};

/**
 * Realm URL as seen by the browser. Keycloak uses it as issuer (`iss`)
 * of the tokens that users obtain when logging in.
 */
export const getPublicKeycloakRealmUrl = (opts: Opts) => {
  return getRealmUrl(opts.KC_PUBLIC_URL, opts.KC_REALM);
};

export const harmonizePublicKey = (pk: string|undefined) => {
  if (!pk) {
    return;
  }
  const prefix = '-----BEGIN PUBLIC KEY-----';
  const suffix = '-----END PUBLIC KEY-----';
  if (pk.startsWith(prefix) && pk.endsWith(suffix)) {
    return pk;
  }
  return `${prefix}\n${pk}\n${suffix}`;
};

export const decodeToken = (token: string|undefined, opts: Opts) => {
  const logger = setupLogger({ label: 'keycloak' });

  if (!token) {
    return;
  }

  // user tokens are issued to the browser, so their issuer is the public URL
  const issuerUrl = getPublicKeycloakRealmUrl(opts);
  const publicKey = opts.KC_PUBLIC_KEY;
  const verifyOpts: VerifyOptions = {
    issuer: issuerUrl,
    // only accept the algorithm keycloak signs with by default
    algorithms: ['RS256']
  };
  try {
    const decodedToken = jwt.verify(token, publicKey, verifyOpts);
    if (decodedToken instanceof Error) {
      logger.debug('Failed to decode token. Token invalid.');
      return;
    }
    logger.debug('Token verified successfully');
    return decodedToken as JwtPayload;
  } catch (err) {
    logger.debug(`Failed to decode token. Token invalid: ${err instanceof Error ? err.message : err}`);
    if (logger.isDebugEnabled()) {
      // unverified claims, only for comparing them with the expected values
      const claims = jwt.decode(token) as JwtPayload | null;
      const exp = claims?.exp;
      const expiresAt = typeof exp === 'number' && Number.isFinite(exp) ? new Date(exp * 1000) : undefined;
      const expirationLog = expiresAt && Number.isFinite(expiresAt.getTime())
        ? ` (expires ${expiresAt.toISOString()})`
        : '';
      logger.debug(`Expected issuer: ${issuerUrl}, algorithm: RS256. Unverified token claims: ` +
        toLogString({ iss: claims?.iss, azp: claims?.azp, aud: claims?.aud, exp: claims?.exp }) +
        expirationLog);
    }
  }
};

export const getTokenFromHeader = (authorization: string|undefined) => {
  const logger = setupLogger({ label: 'keycloak' });
  if (!authorization) {
    logger.debug('No authorization header present. Handling request as anonymous user.');
    return;
  }
  const [scheme, token] = authorization.split(' ');
  if (!scheme || scheme.toLowerCase() !== 'bearer') {
    logger.debug('Authorization header has unsupported authentication scheme. Handling request as anonymous user.');
    return;
  }
  return token;
};

export const getRolesFromToken = (decodedToken: JwtPayload|undefined, opts: Opts) => {
  return decodedToken?.resource_access?.[opts.KC_CLIENT_APP_ID]?.roles ?? [];
};

// refresh the token this long before it expires, so it does not expire while a request is running
const POSTGREST_JWT_EXPIRY_MARGIN_MS = 30_000;
// shortcut: parallel requests on a cold cache each fetch a token; share an in-flight promise if Keycloak load matters
const postgrestJwtCache = new Map<string, { token: string; expiresAt: number }>();

/** Clears the cached postgrest tokens. */
export const clearPostgrestJwtCache = () => postgrestJwtCache.clear();

/**
 * Get the token used for authenticating with postgrest.
 * The token is cached until shortly before it expires.
 * @param opts The opts.
 * @returns The token or undefined if authentication failed.
 */
export const getPostgrestJwt = async (opts: Opts) => {
  const logger = setupLogger({ label: 'keycloak' });
  const url = `${getKeycloakRealmUrl(opts)}/protocol/openid-connect/token`;
  const cacheKey = `${url}|${opts.POSTGREST_JWT_CLIENT_ID}`;
  const cached = postgrestJwtCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    logger.debug(`Using cached postgrest jwt for client ${opts.POSTGREST_JWT_CLIENT_ID}`);
    return cached.token;
  }

  logger.debug(`Requesting postgrest jwt for client ${opts.POSTGREST_JWT_CLIENT_ID} from ${url}`);

  const payload = {
    // eslint-disable-next-line camelcase
    client_id: opts.POSTGREST_JWT_CLIENT_ID,
    // eslint-disable-next-line camelcase
    client_secret: opts.POSTGREST_KEYCLOAK_CLIENT_SECRET,
    // eslint-disable-next-line camelcase
    grant_type: 'client_credentials'
  };
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(payload).toString()
    });
  } catch (err) {
    // fetch only states "fetch failed", the actual reason (e.g. ECONNREFUSED, ENOTFOUND) is the cause
    logger.error(`Could not reach keycloak at ${url}. Cause: ${getErrorCause(err)}`);
    throw err;
  }
  if (!response.ok) {
    // keycloak responds with error and error_description, e.g. for invalid client credentials
    const body = await response.text().catch(() => '');
    logger.error(`Failed to get postgrest jwt from ${url}. Status: ${response.status}. Response: ${truncate(body)}`);
    return;
  }
  const data = await response.json();

  if (logger.isDebugEnabled()) {
    // decoded without verification, only for logging
    const jwtPayload = jwt.decode(data.access_token) as JwtPayload | null;
    logger.debug(`Got postgrest jwt (expires in ${data.expires_in}s). Claims: ` + toLogString({
      iss: jwtPayload?.iss,
      azp: jwtPayload?.azp,
      role: jwtPayload?.role,
      // eslint-disable-next-line camelcase
      resource_access: jwtPayload?.resource_access
    }));
  }

  if (data.access_token && typeof data.expires_in === 'number') {
    postgrestJwtCache.set(cacheKey, {
      token: data.access_token,
      expiresAt: Date.now() + data.expires_in * 1000 - POSTGREST_JWT_EXPIRY_MARGIN_MS
    });
  }

  return data.access_token;
};
