import { Request } from 'express';

import { FormConfig } from './formConfig';

export interface FormConfigRequest extends Request {
  formConfig: FormConfig;
  // itemId is only set on the item routes; required so the casts in api/form.ts fit their route params
  params: Request['params'] & { formId: string; itemId: string; fileIdentifier?: string | string[] };
  userRoles: string[];
}
