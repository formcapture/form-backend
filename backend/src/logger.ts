import { AsyncLocalStorage } from 'node:async_hooks';

import { createLogger, format, Logger, transports } from 'winston';

import { Opts } from './types/opts';

const { combine, timestamp } = format;

/** Holds the id of the request currently being handled, so log lines can be correlated. */
export const requestContext = new AsyncLocalStorage<{ requestId: string }>();

const MAX_LOG_STRING_LENGTH = 200;

/**
 * Truncates long strings (e.g. base64 encoded files or HTML error pages) for logging.
 * @param value The string.
 * @returns The string, truncated if it is too long.
 */
export const truncate = (value: string) => value.length > MAX_LOG_STRING_LENGTH
  ? `${value.slice(0, MAX_LOG_STRING_LENGTH)}… (${value.length} chars)`
  : value;

/**
 * Serializes a value for logging. Long strings are truncated.
 * @param value The value to serialize.
 * @returns The serialized value.
 */
export const toLogString = (value: unknown) => {
  try {
    return JSON.stringify(value, (key, v) => typeof v === 'string' ? truncate(v) : v) ?? String(value);
  } catch {
    return String(value);
  }
};

/**
 * Gets the underlying reason of an error. E.g. fetch only states "fetch failed",
 * while the actual reason (ECONNREFUSED, ENOTFOUND, …) is its cause.
 * @param err The error.
 * @returns The cause as string.
 */
export const getErrorCause = (err: unknown) => {
  if (!(err instanceof Error)) {
    return String(err);
  }
  const cause = err.cause;
  // e.g. "localhost" resolving to IPv4 and IPv6: one error per address, the AggregateError has no message
  if (cause instanceof AggregateError) {
    return cause.errors.map(e => e instanceof Error ? e.message : String(e)).join('; ');
  }
  if (cause instanceof Error) {
    return `${cause.name}: ${cause.message || (cause as NodeJS.ErrnoException).code}`;
  }
  return cause !== undefined ? toLogString(cause) : err.message;
};

/**
 * Serializes a postgrest error for logging on error level. Only contains the parts without
 * row values, as e.g. the details of a constraint violation contain the values of the row.
 * @param error The postgrest error.
 * @returns The serialized error.
 */
export const toPgErrorLogString = (error: unknown) => {
  if (!error || typeof error !== 'object') {
    return toLogString(error);
  }
  const { code, message, hint } = error as Record<string, unknown>;
  return toLogString({ code, message, hint });
};

/**
 * Gets the opts with secrets masked, so they can be logged.
 * @param opts The opts.
 * @returns The opts with masked secrets.
 */
export const getLoggableOpts = (opts: Opts) => ({
  ...opts,
  POSTGREST_KEYCLOAK_CLIENT_SECRET: opts.POSTGREST_KEYCLOAK_CLIENT_SECRET ? '***' : '<unset>'
});

// One logger per level and environment. Every logger with its own transport stays in memory,
// so the labelled loggers are cheap children of these.
const baseLoggers = new Map<string, Logger>();

/**
 * Clears the cached loggers. The console transport binds console.log when it is created,
 * so tests spying on console.log must call this after installing the spy.
 */
export const clearLoggerCache = () => baseLoggers.clear();

export const setupLogger = (opts: {label: string}) => {
  // read on every call, so LOG_LEVEL from the .env file (loaded on startup) is respected
  const level = process.env.LOG_LEVEL || 'info';
  const isProduction = process.env.NODE_ENV === 'production';
  const key = `${level}|${isProduction}`;
  const baseLogger = baseLoggers.get(key);
  if (baseLogger) {
    return baseLogger.child({ label: opts.label });
  }

  const formBackendFormat = format.printf((fOpts) => {
    const requestId = requestContext.getStore()?.requestId;
    const reqLabel = requestId ? ` [req ${requestId}]` : '';
    // errors passed as log argument provide their stack
    const stack = fOpts.stack ? `\n${fOpts.stack}` : '';
    const levelName = fOpts.level.toLocaleUpperCase();
    return `${fOpts.timestamp} [${fOpts.label}]${reqLabel} ${levelName}: ${fOpts.message}${stack}`;
  });

  const formatOpts = combine(
    timestamp(),
    formBackendFormat
  );

  const newBaseLogger = createLogger({
    level,
    format: formatOpts,
    // When not in production, we need to write to console instead stdout
    // in order to see the logs in the attached process (e.g. in VSCode).
    transports: [new transports.Console({forceConsole: !isProduction})]
  });
  baseLoggers.set(key, newBaseLogger);
  return newBaseLogger.child({ label: opts.label });
};
