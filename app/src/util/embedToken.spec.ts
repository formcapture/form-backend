import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RECEIVE_EVENTS, SEND_EVENTS } from '../constants/events';
import { getEmbedToken, setEmbedToken } from '../singletons/keycloak';

import { EMBED_TOKEN_TIMEOUT_MS, requestEmbedToken } from './embedToken';

const answer = (token: string | undefined, origin = window.location.origin) => {
  window.dispatchEvent(new MessageEvent('message', {
    data: { type: RECEIVE_EVENTS.token, payload: { token } },
    origin
  }));
};

describe('requestEmbedToken', () => {
  let parent: { origin: string; postMessage: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    setEmbedToken(undefined);
    parent = { origin: window.location.origin, postMessage: vi.fn() };
    vi.spyOn(window, 'parent', 'get').mockReturnValue(parent as unknown as Window);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('resolves undefined without asking if not embedded', async () => {
    vi.spyOn(window, 'parent', 'get').mockReturnValue(window);

    await expect(requestEmbedToken()).resolves.toBeUndefined();
  });

  it('asks the parent and resolves with its token, later tokens replace it', async () => {
    const promise = requestEmbedToken();
    expect(parent.postMessage).toHaveBeenCalledWith({ type: SEND_EVENTS.requestToken }, parent.origin);

    answer('portal-token');
    await expect(promise).resolves.toBe('portal-token');
    expect(getEmbedToken()).toBe('portal-token');

    answer('refreshed-token');
    expect(getEmbedToken()).toBe('refreshed-token');
    answer(undefined);
    expect(getEmbedToken()).toBeUndefined();
  });

  it('ignores tokens from other origins', async () => {
    vi.useFakeTimers();
    const promise = requestEmbedToken();

    answer('evil-token', 'https://evil.example');
    vi.advanceTimersByTime(EMBED_TOKEN_TIMEOUT_MS);

    await expect(promise).resolves.toBeUndefined();
    expect(getEmbedToken()).toBeUndefined();
  });

  it('resolves undefined if the parent does not answer in time', async () => {
    vi.useFakeTimers();
    const promise = requestEmbedToken();

    vi.advanceTimersByTime(EMBED_TOKEN_TIMEOUT_MS);

    await expect(promise).resolves.toBeUndefined();
  });

  it('resolves undefined if the parent is cross-origin', async () => {
    vi.spyOn(window, 'parent', 'get').mockReturnValue({
      get origin(): string {
        throw new DOMException('Blocked a frame', 'SecurityError');
      }
    } as unknown as Window);

    await expect(requestEmbedToken()).resolves.toBeUndefined();
  });
});
