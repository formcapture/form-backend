import { NextFunction, Response } from 'express';
import { Logger } from 'winston';

import { FormBackendErrorCode } from '../errors/FormBackendErrorCode';
import {
  AuthenticationError,
  FormRequestError,
  GenericRequestError
} from '../errors/GenericRequestError';
import { checkFilterParams } from '../filter/filter';
import { getPostgrestJwt } from '../keycloak/keycloak';
import { setupLogger, toLogString } from '../logger';
import { FileProcessor } from '../processor/file';
import { FormProcessor } from '../processor/form';
import { FormConfigRequest } from '../types/formConfigRequest';
import { Opts } from '../types/opts';

const getSingleParam = (param: string | string[] | undefined) => {
  return typeof param === 'string' ? param : undefined;
};

class FormService {
  #opts: Opts;
  #logger: Logger;

  constructor(opts: Opts) {
    this.#opts = opts;
    this.#logger = setupLogger({ label: 'formService' });
  }

  async getForm(req: FormConfigRequest, res: Response, next: NextFunction) {
    try {
      const formId = getSingleParam(req.params.formId);
      const {
        formConfig,
        userRoles
      } = req;

      if (!formId) {
        next(new GenericRequestError('No formId provided', 400, {errorCode: FormBackendErrorCode.FORM_ID_MISSING}));
        return;
      }

      const {
        filterKey,
        filterOp,
        filterValue,
        order,
        orderBy,
        startRow = '0',
        endRow = '10'
      } = req.query;
      if (order !== null && order !== undefined && order !== 'asc' && order !== 'desc') {
        next(new FormRequestError(
          'Invalid value for argument "order". Must be "asc" or "desc"', 400, {
            errorCode: FormBackendErrorCode.INVALID_ORDER
          }));
        return;
      }
      // Query params are strings or arrays. We only support strings.
      if (orderBy !== null && orderBy !== undefined && typeof orderBy !== 'string') {
        next(new FormRequestError(
          'Invalid value for argument "orderBy"', 400, {
            errorCode: FormBackendErrorCode.INVALID_ORDER_BY
          }));
        return;
      }
      // Query params are strings or arrays. We only support strings.
      if (typeof startRow !== 'string') {
        next(new FormRequestError(
          'Invalid value for argument "startRow"', 400, {
            errorCode: FormBackendErrorCode.INVALID_PAGE
          }));
        return;
      }
      if (typeof endRow !== 'string') {
        next(new FormRequestError(
          'Invalid value for argument "endRow"', 400, {
            errorCode: FormBackendErrorCode.INVALID_PAGE
          }));
        return;
      }
      let filter;
      if (!checkFilterParams(filterKey as string, filterOp as string, filterValue as string)) {
        // Invalid set of filter params
        next(new FormRequestError(
          'Invalid filter parameter combination.', 400, {
            errorCode: FormBackendErrorCode.INVALID_FILTER
          }));
        return;
      } else if (filterKey && typeof filterKey === 'string' &&
        filterOp && typeof filterOp === 'string' &&
        filterValue && typeof filterValue === 'string'
      ) {
        // Valid filter set
        filter = {
          filterKey,
          filterOp,
          filterValue
        };
      }
      const parsedStartRow = Number(startRow);
      const parsedEndRow = Number(endRow);
      if (!Number.isFinite(parsedStartRow) || !Number.isFinite(parsedEndRow) ||
        parsedStartRow < 0 || parsedEndRow <= parsedStartRow) {
        next(new FormRequestError(
          'Invalid value for arguments "startRow" and "endRow". Must be a valid row range.', 400, {
            errorCode: FormBackendErrorCode.INVALID_PAGE
          }));
        return;
      }
      this.#logger.debug(`Getting table form ${formId}. Rows: ${parsedStartRow}-${parsedEndRow}, ` +
        `order: ${order}, orderBy: ${orderBy}, filter: ${toLogString(filter)}, user roles: ${toLogString(userRoles)}`);

      const postgrestToken = await getPostgrestJwt(this.#opts);
      if (!postgrestToken) {
        next(new AuthenticationError('Failed to get postgrest token'));
        return;
      }

      const formProcessor = await FormProcessor.createFormProcessor(
        this.#opts,
        formConfig,
        formId,
        userRoles,
        postgrestToken,
        order,
        orderBy
      );

      const processedForm = await formProcessor.getTableForm(parsedStartRow, parsedEndRow, filter);
      this.#logger.debug(`Returning table form ${formId}: config ${processedForm?.config ? 'present' : 'missing'}, ` +
        `${processedForm?.data?.data.length ?? 'no'} rows of ${processedForm?.data?.count ?? 'unknown'} total`);
      return res.json(processedForm);
    } catch (err) {
      if (err instanceof GenericRequestError) {
        this.#logger.debug('Cannot get form:', err);
      } else if (err instanceof Error) {
        this.#logger.error('Cannot get form:', err);
      }
      next(err);
    }
  }

  async getEmptyForm(req: FormConfigRequest, res: Response, next: NextFunction) {
    try {
      const formId = getSingleParam(req.params.formId);

      const {
        formConfig,
        userRoles
      } = req;

      if (!formId) {
        next(new GenericRequestError('No formId provided', 400, {errorCode: FormBackendErrorCode.FORM_ID_MISSING}));
        return;
      }

      this.#logger.debug(`Getting empty form ${formId}. User roles: ${toLogString(userRoles)}`);

      const postgrestToken = await getPostgrestJwt(this.#opts);
      if (!postgrestToken) {
        next(new AuthenticationError('Failed to get postgrest token'));
        return;
      }

      const formProcessor = await FormProcessor.createFormProcessor(
        this.#opts,
        formConfig,
        formId,
        userRoles,
        postgrestToken
      );

      const processedForm = await formProcessor.getEmptyItemForm();
      this.#logger.debug(`Returning empty form ${formId}: config ${processedForm?.config ? 'present' : 'missing'}`);
      return res.json(processedForm);
    } catch (err) {
      if (err instanceof GenericRequestError) {
        this.#logger.debug('Cannot get empty form:', err);
      } else if (err instanceof Error) {
        this.#logger.error('Cannot get empty form:', err);
      }
      next(err);
    }
  }

  async getFormItem(req: FormConfigRequest, res: Response, next: NextFunction) {
    try {
      const formId = getSingleParam(req.params.formId);
      const itemId = getSingleParam(req.params.itemId);
      const {
        formConfig,
        userRoles
      } = req;

      if (!formId) {
        next(new GenericRequestError('No formId provided', 400, {errorCode: FormBackendErrorCode.FORM_ID_MISSING}));
        return;
      }
      if (!itemId) {
        next(new GenericRequestError('No itemId provided', 400, {errorCode: FormBackendErrorCode.ITEM_ID_MISSING}));
        return;
      }

      this.#logger.debug(`Getting item ${itemId} of form ${formId}. User roles: ${toLogString(userRoles)}`);

      const postgrestToken = await getPostgrestJwt(this.#opts);
      if (!postgrestToken) {
        next(new AuthenticationError('Failed to get postgrest token'));
        return;
      }

      const formProcessor = await FormProcessor.createFormProcessor(
        this.#opts,
        formConfig,
        formId,
        userRoles,
        postgrestToken
      );

      const processedForm = await formProcessor.getItemForm(itemId);
      this.#logger.debug(`Returning item ${itemId} of form ${formId}: ` +
        `config ${processedForm?.config ? 'present' : 'missing'}, ` +
        `${processedForm?.data?.data.length ?? 'no'} rows found`);
      return res.json(processedForm);
    } catch (err) {
      if (err instanceof GenericRequestError) {
        this.#logger.debug('Cannot get formItem:', err);
      } else if (err instanceof Error) {
        this.#logger.error('Cannot get formItem:', err);
      }
      next(err);
    }
  }

  async createFormItem(req: FormConfigRequest, res: Response, next: NextFunction) {
    try {
      const formId = getSingleParam(req.params.formId);
      const {
        formConfig,
        userRoles
      } = req;

      if (!formId) {
        next(new GenericRequestError('No formId provided', 400, {errorCode: FormBackendErrorCode.FORM_ID_MISSING}));
        return;
      }

      this.#logger.debug(`Creating form item ${toLogString(req.body)} for formId ${formId}. ` +
        `User roles: ${toLogString(userRoles)}`);

      const postgrestToken = await getPostgrestJwt(this.#opts);
      if (!postgrestToken) {
        next(new AuthenticationError('Failed to get postgrest token'));
        return;
      }

      const formProcessor = await FormProcessor.createFormProcessor(
        this.#opts,
        formConfig,
        formId,
        userRoles,
        postgrestToken
      );

      const createResponse = await formProcessor.createFormItem(req.body);
      this.#logger.debug(`Create response for form ${formId}: ${toLogString(createResponse)}`);

      return res.json(createResponse);
    } catch (err) {
      if (err instanceof GenericRequestError) {
        this.#logger.debug('Cannot create formItem:', err);
      } else if (err instanceof Error) {
        this.#logger.error('Cannot create formItem:', err);
      }
      next(err);
    }
  }

  async updateFormItem(req: FormConfigRequest, res: Response, next: NextFunction) {
    try {
      const formId = getSingleParam(req.params.formId);
      const itemId = getSingleParam(req.params.itemId);
      const {
        formConfig,
        userRoles
      } = req;

      if (!formId) {
        next(new GenericRequestError('No formId provided', 400, {errorCode: FormBackendErrorCode.FORM_ID_MISSING}));
        return;
      }

      if (!itemId) {
        next(new GenericRequestError('No itemId provided', 400, {errorCode: FormBackendErrorCode.ITEM_ID_MISSING}));
        return;
      }

      this.#logger.debug(`Updating form item ${itemId} with ${toLogString(req.body)} for formId ${formId}. ` +
        `User roles: ${toLogString(userRoles)}`);

      const postgrestToken = await getPostgrestJwt(this.#opts);
      if (!postgrestToken) {
        next(new AuthenticationError('Failed to get postgrest token'));
        return;
      }

      // TODO should we also check for active table/item view here?
      const formProcessor = await FormProcessor.createFormProcessor(
        this.#opts,
        formConfig,
        formId,
        userRoles,
        postgrestToken
      );
      const updateResponse = await formProcessor.updateFormItem(req.body, itemId);
      this.#logger.debug(`Update response for form ${formId}: ${toLogString(updateResponse)}`);

      return res.json(updateResponse);
    } catch (err) {
      if (err instanceof GenericRequestError) {
        this.#logger.debug('Cannot update formItem:', err);
      } else if (err instanceof Error) {
        this.#logger.error('Cannot update formItem:', err);
      }
      next(err);
    }
  }

  async deleteFormItem(req: FormConfigRequest, res: Response, next: NextFunction) {
    try {
      const formId = getSingleParam(req.params.formId);
      const itemId = getSingleParam(req.params.itemId);
      const {
        formConfig,
        userRoles
      } = req;

      if (!formId) {
        next(new GenericRequestError('No formId provided', 400, {errorCode: FormBackendErrorCode.FORM_ID_MISSING}));
        return;
      }

      if (!itemId) {
        next(new GenericRequestError('No itemId provided', 400, {errorCode: FormBackendErrorCode.ITEM_ID_MISSING}));
        return;
      }

      this.#logger.debug(`Deleting item ${itemId} of form ${formId}. User roles: ${toLogString(userRoles)}`);

      const postgrestToken = await getPostgrestJwt(this.#opts);
      if (!postgrestToken) {
        next(new AuthenticationError('Failed to get postgrest token'));
        return;
      }

      const formProcessor = await FormProcessor.createFormProcessor(
        this.#opts,
        formConfig,
        formId,
        userRoles,
        postgrestToken
      );
      const deleteResponse = await formProcessor.deleteFormItem(itemId);
      this.#logger.debug(`Delete response for form ${formId}: ${toLogString(deleteResponse)}`);

      return res.json(deleteResponse);
    } catch (err) {
      if (err instanceof GenericRequestError) {
        this.#logger.debug('Cannot delete formItem:', err);
      } else if (err instanceof Error) {
        this.#logger.error('Cannot delete formItem:', err);
      }
      next(err);
    }
  }

  async getFile(req: FormConfigRequest, res: Response, next: NextFunction) {
    try {
      const formId = getSingleParam(req.params.formId);
      const fileParam = req.params.fileIdentifier ?? req.params[0];
      const fileIdentifier = Array.isArray(fileParam) ? fileParam.join('/') : getSingleParam(fileParam);

      if (!formId) {
        next(new GenericRequestError('No formId provided', 400, {errorCode: FormBackendErrorCode.FORM_ID_MISSING}));
        return;
      }
      if (!fileIdentifier) {
        next(new GenericRequestError('Invalid file(s).', 404, {
          errorCode: FormBackendErrorCode.INVALID_FILE,
          detailedMessage: 'One or more files are invalid or missing.'
        }));
        return;
      }

      this.#logger.debug(`Getting file ${fileIdentifier} of form ${formId}`);
      const fileProcessor = new FileProcessor({ opts: this.#opts, formId });
      // Making sure that file exists in the expected directory
      // to prevent disclosing files from other directories/forms
      const fileExists = await fileProcessor.fileExists(fileIdentifier);
      if (!fileExists) {
        next(new GenericRequestError('Invalid file(s).', 404, {
          errorCode: FormBackendErrorCode.INVALID_FILE,
          detailedMessage: 'One or more files are invalid or missing.'
        }));
        return;
      }
      const filePath = fileProcessor.getFilePath(fileIdentifier);
      this.#logger.debug(`Sending file ${filePath} from ${this.#opts.FILE_UPLOAD_DIR}`);
      return res.sendFile(filePath, { root: this.#opts.FILE_UPLOAD_DIR });
    } catch (err) {
      if (err instanceof GenericRequestError) {
        this.#logger.debug('Cannot get file:', err);
      } else if (err instanceof Error) {
        this.#logger.error('Cannot get file:', err);
      }
      next(err);
    }
  }
}

export default FormService;
