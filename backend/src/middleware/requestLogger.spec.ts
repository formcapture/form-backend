import { once } from 'events';
import { Server } from 'http';
import { AddressInfo } from 'net';

import express from 'express';

import { clearLoggerCache, requestContext, setupLogger } from '../logger';

import { requestLogger } from './requestLogger';

describe('requestLogger', () => {
  let server: Server;
  let lines: string[];
  let env: NodeJS.ProcessEnv;

  beforeEach(() => {
    lines = [];
    // replaced as a whole, assigning undefined to an env var would set the string "undefined"
    env = process.env;
    process.env = { ...env, LOG_LEVEL: 'debug' };
    jest.spyOn(console, 'log').mockImplementation((line: string) => {
      lines.push(line);
    });
    clearLoggerCache();
  });

  afterEach(async () => {
    process.env = env;
    jest.restoreAllMocks();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });

  const startServer = async () => {
    const app = express();
    app.use(requestLogger());
    const router = express.Router();
    router.use(express.json({ limit: '5mb' }));
    router.get('/slow', async (req, res) => {
      await new Promise(resolve => setTimeout(resolve, 200));
      res.json({});
    });
    router.post('/item', async (req, res) => {
      // the request context must survive body parsing and awaiting
      await new Promise(resolve => setTimeout(resolve, 5));
      setupLogger({ label: 'handler' }).debug('handling');
      res.json({ requestId: requestContext.getStore()?.requestId, size: req.body.file.length });
    });
    app.use('/', router);
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };

  it('provides a request id for all log lines of a request and logs request and response', async () => {
    const url = await startServer();
    const file = 'A'.repeat(2_000_000);

    const response = await fetch(`${url}/item?foo=bar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret-token' },
      body: JSON.stringify({ file })
    });
    const body = await response.json();
    // wait for the finish event to be logged
    await new Promise(resolve => setTimeout(resolve, 10));

    expect(body.size).toBe(file.length);
    expect(body.requestId).toMatch(/^[0-9a-f]{8}$/);
    const reqLabel = `[req ${body.requestId}]`;
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain(`[request] ${reqLabel} DEBUG: → POST /item?foo=bar (authorization header: yes)`);
    expect(lines[1]).toContain(`[handler] ${reqLabel} DEBUG: handling`);
    expect(lines[2]).toContain(`[request] ${reqLabel} DEBUG: ← POST /item?foo=bar 200 in `);
    expect(lines[2]).toMatch(/ \d+ ms$/);
    expect(lines.join('\n')).not.toContain('secret-token');
  });

  it('logs requests aborted by the client', async () => {
    const url = await startServer();
    const controller = new AbortController();

    const request = fetch(`${url}/slow`, { signal: controller.signal });
    setTimeout(() => controller.abort(), 50);
    await expect(request).rejects.toThrow();
    // wait until the handler is done
    await new Promise(resolve => setTimeout(resolve, 300));

    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(/\[request\] \[req [0-9a-f]{8}\] DEBUG: ← GET \/slow aborted by client in \d+ ms$/);
  });

  it('uses a different id per request', async () => {
    const url = await startServer();
    const post = () => fetch(`${url}/item`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file: 'a' })
    }).then(r => r.json());

    const [first, second] = await Promise.all([post(), post()]);

    expect(first.requestId).not.toBe(second.requestId);
  });
});
