import Keycloak from 'keycloak-js';

let keycloakInst: Keycloak | undefined = undefined;

export const getKeycloakInst = () => {
  return keycloakInst;
};

export const setKeycloakInst = (newKeycloakInst: Keycloak) => {
  keycloakInst = newKeycloakInst;
};

// access token of the embedding Masterportal (see util/embedToken.ts), kept in memory only
let embedToken: string | undefined = undefined;

export const getEmbedToken = () => {
  return embedToken;
};

export const setEmbedToken = (newEmbedToken: string | undefined) => {
  embedToken = newEmbedToken;
};
