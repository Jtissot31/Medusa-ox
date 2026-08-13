/**
 * Route relay delivery blobs — messages vs encrypted VoIP signaling
 * (identity OT redeem arrives as call_signal and is handled in callSignaling).
 * Alias contact / handshake envelopes are ingested via handshakeSignaling.
 */
import type { IdentityKeypair } from '../crypto';
import { ingestDeliveryBlobs } from '../network/messaging';
import type { DeliveryBlob } from '../network/types';

import { getMyAlias } from './contactService';
import { ingestCallSignalFrame } from './callSignaling';
import { ingestHandshakeBlob, parseHandshakeEnvelope } from './handshakeSignaling';

export async function ingestRelayDeliveries(
  identity: IdentityKeypair,
  blobs: DeliveryBlob[],
): Promise<void> {
  const messageBlobs: DeliveryBlob[] = [];
  let myAlias: string | null = null;
  try {
    // Mint/load alias so sealed blind-index requests are never dropped.
    myAlias = await getMyAlias();
  } catch {
    myAlias = null;
  }

  for (const blob of blobs) {
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(blob.sealedEnvelopeJson) as Record<string, unknown>;
    } catch {
      messageBlobs.push(blob);
      continue;
    }

    if (
      parsed?.kind === 'call_signal' &&
      typeof parsed.ciphertextHex === 'string' &&
      typeof parsed.nonceHex === 'string'
    ) {
      ingestCallSignalFrame(
        {
          ciphertextHex: parsed.ciphertextHex,
          nonceHex: parsed.nonceHex,
        },
        identity,
      );
      continue;
    }

    if (
      parsed?.kind === 'contact_request_sealed' ||
      parsed?.kind === 'handshake_accept'
    ) {
      if (parseHandshakeEnvelope(blob.sealedEnvelopeJson)) {
        // Retry alias load once if first attempt failed (SecureStore race).
        if (!myAlias && parsed.kind === 'contact_request_sealed') {
          try {
            myAlias = await getMyAlias();
          } catch {
            /* still null — ingestHandshakeBlob no-ops sealed without alias */
          }
        }
        await ingestHandshakeBlob(identity, blob, myAlias);
      }
      continue;
    }

    if (parsed?.kind === 'delivery_ack') {
      await ingestDeliveryBlobs(identity, [blob]);
      continue;
    }

    messageBlobs.push(blob);
  }

  if (messageBlobs.length > 0) {
    await ingestDeliveryBlobs(identity, messageBlobs);
  }
}

/** Handle live call_signal frames pushed directly over WebSocket. */
export function ingestLiveCallSignal(
  identity: IdentityKeypair,
  frame: { ciphertextHex: string; nonceHex: string },
): void {
  ingestCallSignalFrame(frame, identity);
}
