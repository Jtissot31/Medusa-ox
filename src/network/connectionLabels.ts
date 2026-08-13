import type { RelayConnectionState } from './types';

/** Libellé utilisateur pour l’état du relais WebSocket (sans détail oignon). */
export function connectionLabelFr(state: RelayConnectionState): string {
  switch (state) {
    case 'connecting':
      return 'Connexion…';
    case 'connected':
    case 'subscribed':
      return 'Connecté';
    default:
      return 'Hors ligne';
  }
}

/** Libellé utilisateur pour l’état du chiffrement de bout en bout. */
export function encryptionLabelFr(e2eeActive: boolean): string {
  return e2eeActive ? 'E2EE actif' : 'Chiffré';
}

/** Sous-titre compact pour l’en-tête de conversation (une seule ligne, discret). */
export function headerStatusSubtitleFr(
  relayState: RelayConnectionState,
  e2eeActive: boolean,
): string {
  if (relayState === 'connecting') {
    return 'Connexion…';
  }
  const connection = connectionLabelFr(relayState);
  const encryption = e2eeActive ? 'E2EE' : 'chiffré';
  return `${connection} · ${encryption}`;
}
