import { RECEIVE_EVENTS, SEND_EVENTS } from '../constants/events';
import { setEmbedToken } from '../singletons/keycloak';

import { receiveMessage, sendMessage } from './postMessage';

// shortcut: fixed wait for the portal's answer, only paid with an embedit version that does not answer;
// make it configurable if portals answer slower
export const EMBED_TOKEN_TIMEOUT_MS = 500;

/**
 * Asks the embedding Masterportal (embedit addon) for the token of its login and keeps it
 * up to date afterwards (token refresh, logout).
 * Needed if Keycloak runs on another site than the portal: then the browser blocks
 * Keycloak's session cookies in the iframe and keycloak-js cannot get a token itself.
 * @returns The first token, or undefined if not embedded, not logged in or no answer in time.
 */
export const requestEmbedToken = (): Promise<string | undefined> => {
  if (window.parent === window) {
    return Promise.resolve(undefined);
  }
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(undefined), EMBED_TOKEN_TIMEOUT_MS);
    const onMessage = (evt: MessageEvent) => {
      const message = receiveMessage(window.parent, evt);
      if (message?.data?.type !== RECEIVE_EVENTS.token) {
        return;
      }
      const token = message.data.payload?.token;
      setEmbedToken(token);
      clearTimeout(timer);
      resolve(token);
    };
    window.addEventListener('message', onMessage);
    try {
      sendMessage(window.parent, SEND_EVENTS.requestToken);
    } catch {
      // cross-origin parent: reading its origin throws, it cannot be the embedit addon
      window.removeEventListener('message', onMessage);
      clearTimeout(timer);
      resolve(undefined);
    }
  });
};
