import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { loadIdentity, wipeIdentitySecrets } from '../../crypto';
import {
  ensureRelaySubscribed,
  getRelayClient,
} from '../../network';
import {
  ingestLiveCallSignal,
  ingestRelayDeliveries,
  startIncomingCallListener,
  stopIncomingCallListener,
} from '../../services';

import { IncomingCallOverlay } from './IncomingCallOverlay';

/**
 * Global incoming-call layer — overlay + relay/call_signal wiring while vault is open.
 */
export function IncomingCallHost() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let unsubRelay: (() => void) | null = null;
    let stopListener: (() => void) | null = null;
    let appSub: { remove: () => void } | null = null;

    void (async () => {
      const identity = await loadIdentity();
      if (cancelled) {
        if (identity) {
          wipeIdentitySecrets(identity);
        }
        return;
      }
      if (!identity) {
        return;
      }

      // Attach decrypt listeners BEFORE mailbox drain so web→native rings are not lost.
      stopListener = startIncomingCallListener(identity);
      const client = getRelayClient();
      unsubRelay = client.subscribe((ev) => {
        if (ev.type === 'call_signal') {
          ingestLiveCallSignal(identity, ev);
        }
        if (ev.type === 'delivery') {
          void ingestRelayDeliveries(identity, ev.blobs);
        }
      });

      try {
        await ensureRelaySubscribed(identity);
        client.refreshMailbox();
      } catch {
        /* relay banner in hub; still listen for later reconnect */
      }

      appSub = AppState.addEventListener('change', (next) => {
        if (next !== 'active') {
          return;
        }
        void ensureRelaySubscribed(identity)
          .then(() => {
            getRelayClient().refreshMailbox();
          })
          .catch(() => {
            /* reconnect handled by client */
          });
      });

      if (!cancelled) {
        setReady(true);
      }
    })();

    return () => {
      cancelled = true;
      unsubRelay?.();
      stopListener?.();
      stopIncomingCallListener();
      appSub?.remove();
      setReady(false);
    };
  }, []);

  if (!ready) {
    return null;
  }

  return <IncomingCallOverlay />;
}
