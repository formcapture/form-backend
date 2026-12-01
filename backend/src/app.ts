import path from 'path';

import { PostgrestClient } from '@supabase/postgrest-js';
import dotenv from 'dotenv';
import express from 'express';
import helmet from 'helmet';

import createApiRouter from './api/index';
import { getPostgrestJwt, harmonizePublicKey } from './keycloak/keycloak';
import { getLoggableOpts, setupLogger } from './logger';
import { Opts } from './types/opts';

export const runapp = async () => {
  const opts = await prepare();
  const isReady = await checkConnection(opts);
  if (!isReady) {
    process.exit(1);
  }
  run(opts);
};

const prepare = async () => {
  dotenv.config();
  const logger = setupLogger({ label: 'app:prepare' });
  logger.debug(`Preparing app (NODE_ENV: ${process.env.NODE_ENV}, LOG_LEVEL: ${process.env.LOG_LEVEL ?? 'info'})`);

  const opts: Opts = {
    FILE_UPLOAD_DIR: process.env.FILE_UPLOAD_DIR ?? 'files',
    FORM_CONFIGS_DIR: process.env.FORM_CONFIGS_DIR ?? 'form_configs',
    KC_AUTH_SERVER_URL: process.env.KC_AUTH_SERVER_URL,
    KC_PUBLIC_URL: process.env.KC_PUBLIC_URL,
    KC_CLIENT_APP_ID: process.env.KC_CLIENT_APP_ID,
    KC_PUBLIC_KEY: harmonizePublicKey(process.env.KC_PUBLIC_KEY),
    KC_REALM: process.env.KC_REALM,
    LOG_LEVEL: process.env.LOG_LEVEL ?? 'info',
    POSTGREST_DEFAULT_SCHEMA: process.env.POSTGREST_DEFAULT_SCHEMA ?? 'public',
    POSTGREST_JWT_CLIENT_ID: process.env.POSTGREST_JWT_CLIENT_ID,
    POSTGREST_KEYCLOAK_CLIENT_SECRET: process.env.POSTGREST_KEYCLOAK_CLIENT_SECRET,
    POSTGREST_URL: process.env.POSTGREST_URL ?? 'http://postgrest:3000',
    SIZE_LIMIT: process.env.SIZE_LIMIT ?? '100kb'
  } as Opts;

  const requiredKeys: (keyof Opts)[] = [
    'KC_AUTH_SERVER_URL',
    'KC_PUBLIC_URL',
    'KC_CLIENT_APP_ID',
    'KC_PUBLIC_KEY',
    'KC_REALM',
    'POSTGREST_JWT_CLIENT_ID',
    'POSTGREST_KEYCLOAK_CLIENT_SECRET'
  ];

  const missingKeys = requiredKeys.filter(key => opts[key] === undefined);

  if (missingKeys.length > 0) {
    logger.error(`Missing required env keys: ${missingKeys.join(', ')}`);
    process.exit(1);
  }

  return opts;
};

export const checkConnection = async (opts: Opts): Promise<boolean> => {
  const logger = setupLogger({ label: 'app:checkConnection' });
  logger.debug(`Checking connection to postgrest at ${opts.POSTGREST_URL} (schema ${opts.POSTGREST_DEFAULT_SCHEMA})`);
  const postgrestToken = await getPostgrestJwt(opts);
  if (!postgrestToken) {
    logger.error('Failed to get postgrest token for postgrest client');
    return false;
  }

  const pgClient = new PostgrestClient(opts.POSTGREST_URL, {
    schema: opts.POSTGREST_DEFAULT_SCHEMA,
    headers: {
      Authorization: `Bearer ${postgrestToken}`
    }
  });

  const response = await pgClient
    .schema(opts.POSTGREST_DEFAULT_SCHEMA)
    .from('__form_backend_healthcheck')
    .update({
      // eslint-disable-next-line camelcase
      last_start: new Date().toISOString()
    })
    .eq('id', 1);
  logger.debug(`Healthcheck response: status ${response.status} ${response.statusText}`);
  if (response.status && response.status >= 200 && response.status < 300) {
    logger.info('App is ready - Connected via postgrest correctly.');
    return true;
  }

  logger.error('App is not ready - Could not connect via postgrest correctly. Exiting.');
  logger.error(`Status: ${response.status}`);
  logger.error(`StatusText: ${response.statusText}`);
  logger.error(`Error: ${JSON.stringify(response.error)}`);
  if (response.error?.code === '42501') {
    logger.error('Insufficient privileges for role "formbackend" - ' +
      'Make sure the database migrations have been run correctly and postgrest is setup up correctly.'
    );
  }
  return false;
};

/**
 * Creates the express app without starting it.
 * @param opts The opts.
 * @returns The express app.
 */
export const createApp = (opts: Opts) => {
  const app = express();

  app.use(helmet({
    contentSecurityPolicy: false
  }));

  app.use('/app', express.static(path.join(__dirname, '..', 'public', 'app')));
  app.use('/docs', express.static(path.join(__dirname, '..', 'public', 'docs')));
  app.use('/', createApiRouter(opts));

  return app;
};

const run = (opts: Opts) => {
  const logger = setupLogger({ label: 'app:run' });
  logger.debug('Running app');
  const port = 3000;

  createApp(opts).listen(port, () => {
    logger.info('----------------------------------------');
    logger.info(`🚀 form-backend listening at localhost:${port}`);
    logger.info('📦 Environment variables loaded:');
    Object.entries(getLoggableOpts(opts)).forEach(([key, value]) => {
      logger.debug(`🌐 ${key}: ${value}`);
    });
    logger.info('----------------------------------------');
  });
};

export default runapp;
