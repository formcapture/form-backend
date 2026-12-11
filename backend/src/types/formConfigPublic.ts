import { Views } from './views';

export interface EnumValue {
  title?: string;
  value?: string | number;
}

export interface EnumSource {
  source?: EnumValue[];
  title?: string;
  value?: string;
}

export interface FormItemProperty {
  type?: 'string';
  readonly?: boolean;
}

export interface FormItem {
  properties?: Record<string, FormItemProperty>;
  readOnly?: boolean;
  type?: 'object';
}

export type FormPropertyFormat = 'integer' | 'character varying' | 'table' | 'location' | 'double precision' |
  'geometry' | 'geometrySelection' | `geometry.(${string})` | `${string}.geometry` | `${string}.geometry(${string})`;

/**
 * A property of the public form configuration, as the app renders it.
 */
export interface FormProperty {
  format?: FormPropertyFormat;
  type?: 'integer' | 'string' | 'boolean' | 'array' | 'object' | 'number';
  description?: string;
  readOnly?: boolean;
  enumSource?: EnumSource[];
  items?: FormItem;
  properties?: FormItem['properties'];
  title?: string;
  media?: any;
}

/**
 * The public form configuration.
 * This is the type that is being used for sending form configurations to the client (the app):
 * it contains no access rules and from the data source only the id column, order and orderBy.
 */
export interface FormConfigPublic {
  type: 'object';
  format?: string;
  title?: string;
  description?: string;
  /** Defines if the form is editable by the user. */
  editable: boolean;
  idColumn: string;
  // from the JSON form configs: the backend only removes keys, it does not check their structure
  properties: Record<string, FormProperty>;
  views: Views;
  order: 'asc' | 'desc';
  orderBy: string;
  refreshLayersIds: string[];
}
