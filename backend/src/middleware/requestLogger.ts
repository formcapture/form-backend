import { randomUUID } from 'node:crypto';

import { NextFunction, Request, Response } from 'express';

import { requestContext, setupLogger } from '../logger';

/**
 * Middleware logging incoming requests and their responses on debug level.
 * Each request gets an id that is added to all log lines written while handling it.
 */
export const requestLogger = () => {
  const logger = setupLogger({ label: 'request' });

  return (req: Request, res: Response, next: NextFunction) => {
    const requestId = randomUUID().slice(0, 8);
    requestContext.run({ requestId }, () => {
      const start = Date.now();
      // never log the header itself, it contains the user token
      const hasAuthHeader = req.headers.authorization ? 'yes' : 'no';
      logger.debug(`→ ${req.method} ${req.originalUrl} (authorization header: ${hasAuthHeader})`);
      // 'close' is also emitted if the client aborts the request. It may be emitted outside of the request context.
      res.on('close', () => requestContext.run({ requestId }, () => {
        const status = res.writableFinished ? res.statusCode : 'aborted by client';
        logger.debug(`← ${req.method} ${req.originalUrl} ${status} in ${Date.now() - start} ms`);
      }));
      next();
    });
  };
};
