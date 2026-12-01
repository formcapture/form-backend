import {
  clearLoggerCache,
  getErrorCause,
  getLoggableOpts,
  requestContext,
  setupLogger,
  toLogString,
  toPgErrorLogString,
  truncate
} from './logger';
import { Opts } from './types/opts';

describe('logger', () => {
  let output: string[];

  beforeEach(() => {
    output = [];
    // outside of production the console transport writes all levels via console.log
    jest.spyOn(console, 'log').mockImplementation((line: string) => {
      output.push(line);
    });
    clearLoggerCache();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('setupLogger', () => {
    it('appends the stack of an error passed as argument', () => {
      const logger = setupLogger({ label: 'test' });
      logger.error('Cannot get form:', new Error('boom'));
      expect(output).toHaveLength(1);
      expect(output[0]).toMatch(/\[test\] ERROR: Cannot get form: boom\nError: boom\n\s+at /);
    });

    it('appends the stack of an error passed as message', () => {
      const logger = setupLogger({ label: 'test' });
      logger.error(new Error('plain'));
      expect(output[0]).toMatch(/ERROR: plain\nError: plain\n\s+at /);
    });

    it('does not append anything for plain messages', () => {
      const logger = setupLogger({ label: 'test' });
      logger.info('hello');
      expect(output[0]).toMatch(/\[test\] INFO: hello$/);
    });

    it('adds the request id of the current request context', () => {
      const logger = setupLogger({ label: 'test' });
      requestContext.run({ requestId: 'ab12' }, () => logger.info('in request'));
      logger.info('outside request');
      expect(output[0]).toMatch(/\[test\] \[req ab12\] INFO: in request$/);
      expect(output[1]).toMatch(/\[test\] INFO: outside request$/);
    });

    it('shares one base logger between labels and keeps the labels apart', () => {
      const first = setupLogger({ label: 'first' });
      const second = setupLogger({ label: 'second' });
      // loggers with their own transport are never freed, so only cheap children may be created per call
      expect(Object.getPrototypeOf(first)).toBe(Object.getPrototypeOf(second));
      first.info('a');
      second.info('b');
      expect(output[0]).toMatch(/\[first\] INFO: a$/);
      expect(output[1]).toMatch(/\[second\] INFO: b$/);
    });

    it('respects a changed LOG_LEVEL', () => {
      // replaced as a whole, assigning undefined to an env var would set the string "undefined"
      const env = process.env;
      try {
        process.env = { ...env, LOG_LEVEL: 'debug' };
        setupLogger({ label: 'test' }).debug('shown');
        process.env = { ...env, LOG_LEVEL: 'info' };
        setupLogger({ label: 'test' }).debug('hidden');
      } finally {
        process.env = env;
      }
      expect(output).toHaveLength(1);
      expect(output[0]).toMatch(/\[test\] DEBUG: shown$/);
    });
  });

  describe('getErrorCause', () => {
    it('returns the cause of an error', () => {
      const err = new Error('fetch failed', { cause: new Error('getaddrinfo ENOTFOUND keycloak') });
      expect(getErrorCause(err)).toBe('Error: getaddrinfo ENOTFOUND keycloak');
      expect(getErrorCause(new Error('outer', { cause: { code: 'ECONNRESET' } }))).toBe('{"code":"ECONNRESET"}');
    });

    it('returns the errors of an aggregated cause', () => {
      // what fetch throws if "localhost" refuses the connection on IPv6 and IPv4
      const cause = Object.assign(new AggregateError([
        new Error('connect ECONNREFUSED ::1:8080'),
        new Error('connect ECONNREFUSED 127.0.0.1:8080')
      ]), { code: 'ECONNREFUSED' });
      expect(getErrorCause(new Error('fetch failed', { cause })))
        .toBe('connect ECONNREFUSED ::1:8080; connect ECONNREFUSED 127.0.0.1:8080');
    });

    it('returns the code of a cause without message', () => {
      const cause = Object.assign(new Error(''), { code: 'ECONNRESET' });
      expect(getErrorCause(new Error('fetch failed', { cause }))).toBe('Error: ECONNRESET');
    });

    it('falls back to the message or the value itself', () => {
      expect(getErrorCause(new Error('plain'))).toBe('plain');
      expect(getErrorCause('just a string')).toBe('just a string');
    });
  });

  describe('getLoggableOpts', () => {
    it('masks the client secret and keeps all other opts', () => {
      const opts = {
        POSTGREST_KEYCLOAK_CLIENT_SECRET: 'super-secret',
        POSTGREST_URL: 'http://postgrest:3000'
      } as Opts;
      const loggableOpts = getLoggableOpts(opts);
      expect(loggableOpts).toEqual({
        POSTGREST_KEYCLOAK_CLIENT_SECRET: '***',
        POSTGREST_URL: 'http://postgrest:3000'
      });
      expect(JSON.stringify(loggableOpts)).not.toContain('super-secret');
    });

    it('marks a missing client secret as unset', () => {
      expect(getLoggableOpts({} as Opts).POSTGREST_KEYCLOAK_CLIENT_SECRET).toBe('<unset>');
    });
  });

  describe('toLogString', () => {
    it('serializes values as JSON', () => {
      expect(toLogString({ a: 1, b: [true, null] })).toBe('{"a":1,"b":[true,null]}');
      expect(toLogString('foo')).toBe('"foo"');
    });

    it('truncates long strings', () => {
      const file = 'data:image/png;base64,' + 'A'.repeat(1000);
      const result = toLogString({ file, name: 'short' });
      expect(result).toBe(`{"file":"${file.slice(0, 200)}… (1022 chars)","name":"short"}`);
    });

    it('falls back to String for values JSON cannot serialize', () => {
      expect(toLogString(undefined)).toBe('undefined');
      const circular: Record<string, unknown> = {};
      circular.self = circular;
      expect(toLogString(circular)).toBe('[object Object]');
    });
  });

  describe('truncate', () => {
    it('keeps short strings and truncates long ones', () => {
      expect(truncate('short')).toBe('short');
      const html = '<html>' + 'x'.repeat(300);
      expect(truncate(html)).toBe(`${html.slice(0, 200)}… (306 chars)`);
    });
  });

  describe('toPgErrorLogString', () => {
    it('only keeps the error code, excluding value-bearing messages and hints', () => {
      const error = {
        code: '22P02',
        message: 'invalid input syntax for type integer: "max@example.org"',
        details: 'Key (email)=(max@example.org) already exists.',
        hint: 'The submitted value "max@example.org" is invalid.'
      };
      const result = toPgErrorLogString(error);
      expect(result).toBe('{"code":"22P02"}');
      expect(result).not.toContain('max@example.org');
    });

    it('handles missing errors', () => {
      expect(toPgErrorLogString(undefined)).toBe('{}');
      expect(toPgErrorLogString(null)).toBe('{}');
    });

    it('does not serialize non-object errors', () => {
      expect(toPgErrorLogString('max@example.org')).toBe('{}');
    });
  });
});
