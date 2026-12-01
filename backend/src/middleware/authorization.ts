import { NextFunction, Response } from 'express';

import { AuthenticationError } from '../errors/GenericRequestError';
import { decodeToken, getRolesFromToken, getTokenFromHeader } from '../keycloak/keycloak';
import { setupLogger, toLogString } from '../logger';
import FormConfigProcessor from '../processor/formConfig';
import { FormConfig } from '../types/formConfig';
import { FormConfigRequest } from '../types/formConfigRequest';
import { Opts } from '../types/opts';

export type Permission = 'readForm' | 'writeForm' | 'tableView' | 'itemView';
export interface AuthorizationOpts {
  opts: Opts;
  requiredPermissions: Permission[];
}
export interface UserRolesLoaderOpts {
  opts: Opts;
}

const checkPermission = (formConfig: FormConfig, permission: Permission, userRoles: string[]) => {
  switch (permission) {
    case 'readForm':
      return FormConfigProcessor.allowsReadForm(formConfig, userRoles);
    case 'writeForm':
      return FormConfigProcessor.allowsWriteForm(formConfig, userRoles);
    case 'tableView':
      return FormConfigProcessor.allowsTableView(formConfig);
    case 'itemView':
      return FormConfigProcessor.allowsItemView(formConfig);
    default:
      return false;
  }
};

/**
 * Middlerware for injecting the user roles into the request object
 * after verifying the token.
 */
export const userRolesLoader = (userRolesLoaderOpts: UserRolesLoaderOpts) => {

  const logger = setupLogger({ label: 'userRolesLoader' });

  return (req: FormConfigRequest, res: Response, next: NextFunction) => {
    try {
      const token = getTokenFromHeader(req.headers.authorization);
      const decodedToken = decodeToken(token, userRolesLoaderOpts.opts);
      const userRoles = getRolesFromToken(decodedToken, userRolesLoaderOpts.opts);
      req.userRoles = userRoles ?? [];
      const clientId = userRolesLoaderOpts.opts.KC_CLIENT_APP_ID;
      logger.debug(`User roles for client ${clientId}: ${toLogString(req.userRoles)}`);
      if (decodedToken && req.userRoles.length === 0) {
        logger.debug(`Token is valid, but contains no roles for client ${clientId}. ` +
          `Clients with roles in token: ${toLogString(Object.keys(decodedToken.resource_access ?? {}))}`);
      }
      next();
    } catch (err) {
      const e = new AuthenticationError('Failed loading user roles');
      logger.debug('User roles loading failed:', err);
      next(e);
    }
  };
};

/**
 * Middleware for checking if the user has the required permissions.
 */
export const authorization = (authorizationOpts: AuthorizationOpts) => {

  const logger = setupLogger({ label: 'authorization' });

  return (req: FormConfigRequest, res: Response, next: NextFunction) => {
    try {
      const userRoles = req.userRoles;
      const permissionResults: { permission: Permission; granted: boolean }[] = [];
      // stops at the first denied permission, like before
      const hasPermission = authorizationOpts.requiredPermissions.every((permission) => {
        const granted = checkPermission(req.formConfig, permission, userRoles);
        permissionResults.push({ permission, granted });
        return granted;
      });
      logger.debug(`Permission check for form ${req.params?.formId}: ${toLogString(permissionResults)}. ` +
        `User roles: ${toLogString(userRoles)}, form access: ${toLogString(req.formConfig?.access)}, ` +
        `form views: ${toLogString(req.formConfig?.views)}`);
      if (hasPermission) {
        return next();
      }
      next(new AuthenticationError(`Insufficient permissions for form ${req.params.formId}`));
    } catch (err) {
      const msg = 'Authorization failed';
      logger.debug(`${msg}:`, err);
      next(new AuthenticationError(msg));
    }
  };
};
