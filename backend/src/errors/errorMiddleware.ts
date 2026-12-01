import { Request, Response, NextFunction } from 'express';

import { setupLogger, toLogString } from '../logger';

import { isGenericRequestError } from './GenericRequestError';

export function errorMiddleware(
  err: Error,
  req: Request,
  res: Response,
  next: NextFunction
): void {
  // created per call, so LOG_LEVEL from the .env file (loaded on startup) is respected
  const logger = setupLogger({ label: 'errorMiddleware' });

  let statusCode = 500;
  const message =
    process.env.NODE_ENV === 'production'
      ? 'Internal Server Error'
      : err.message;

  if (process.env.NODE_ENV !== 'production') {
    logger.error(err);
  }

  if (isGenericRequestError(err)) {
    logger.debug(`Generic request error: ${err.message}`);
    statusCode = err.status || statusCode;
  } else {
    logger.error(`Unhandled error: ${err.message}`);
  }

  logger.debug(`Responding to ${req.method} ${req.originalUrl} with status ${statusCode}. ` +
    `Error: ${err.name}, extra: ${toLogString(isGenericRequestError(err) ? err.extra : undefined)}` +
    // outside of production the error including its stack is already logged above
    (process.env.NODE_ENV === 'production' ? `\n${err.stack}` : ''));

  const responseObject: any = {
    success: false,
    name: err.name || 'InternalServerError',
    statusCode,
    message,
    ...(process.env.NODE_ENV !== 'production' && { stack: err.stack }),
  };

  if (isGenericRequestError(err)) {
    responseObject.extra = err.extra || {};
  }

  res.status(statusCode).json(responseObject);

  next();
}
