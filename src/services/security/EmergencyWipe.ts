/**
 * Emergency wipe — extends duress purge with PQ ratchet zeroization and remote purge hook.
 */
import { wipeStoredIdentity } from '../../crypto/identityStore';
import {
  deleteRatchetState,
  listRatchetConversationIds,
  loadRatchetState,
  wipeState,
} from '../../crypto/pq-double-ratchet';
import { loadFriends } from '../../friends/store';
import { getRelayHttpUrl } from '../../network/config';
import { getOnionRouter } from '../../network/OnionRouter';
import { getRelayClient } from '../../network/websocket';
import { executeDuressPurge, type PurgeResult } from './securityVault';

export type RemotePurgeRequest = {
  fingerprint: string;
  issuedAt: number;
  reason: 'duress' | 'user_initiated' | 'compromise';
};

export type RemotePurgeResult =
  | { ok: true; status: number }
  | { ok: false; error: string; skipped: boolean };

export type EmergencyWipeOptions = {
  /** Conversation IDs whose PQ ratchet state should be wiped. */
  pqConversationIds?: string[];
  /** Attempt remote relay purge API (stub — requires server support). */
  remotePurge?: RemotePurgeRequest;
  /** Pass-through to executeDuressPurge. */
  exitAfterPurge?: boolean;
};

/**
 * Remote purge API stub.
 * POST /v1/purge — relay must implement; returns skipped=true when unavailable.
 */
export async function signalRemotePurge(
  request: RemotePurgeRequest,
): Promise<RemotePurgeResult> {
  const url = `${getRelayHttpUrl()}/v1/purge`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    });
    if (res.status === 404 || res.status === 501) {
      return { ok: false, error: 'Remote purge not implemented on relay.', skipped: true };
    }
    if (!res.ok) {
      return { ok: false, error: `Remote purge failed (${res.status}).`, skipped: false };
    }
    return { ok: true, status: res.status };
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Network error';
    return { ok: false, error: msg, skipped: true };
  }
}

async function collectPqConversationIds(
  explicit?: string[],
): Promise<string[]> {
  const ids = new Set<string>(explicit ?? []);
  try {
    for (const id of await listRatchetConversationIds()) {
      ids.add(id);
    }
  } catch {
    // ignore
  }
  try {
    for (const friend of await loadFriends()) {
      if (friend.conversationId) {
        ids.add(friend.conversationId);
      }
    }
  } catch {
    // ignore
  }
  return [...ids];
}

async function wipePqRatchetSessions(conversationIds: string[]): Promise<void> {
  for (const id of conversationIds) {
    const state = await loadRatchetState(id);
    if (state) {
      wipeState(state);
    } else {
      await deleteRatchetState(id);
    }
  }
}

/** Wipe every known PQ Double Ratchet session (index + friends). */
export async function wipeAllPqRatchetSessions(
  extraIds?: string[],
): Promise<void> {
  const ids = await collectPqConversationIds(extraIds);
  await wipePqRatchetSessions(ids);
}

/**
 * Full emergency wipe: sever sync, zero PQ keys, local duress purge, optional remote signal.
 */
export async function executeEmergencyWipe(
  options: EmergencyWipeOptions = {},
): Promise<PurgeResult & { remotePurge?: RemotePurgeResult }> {
  try {
    getOnionRouter().stop();
  } catch {
    // ignore
  }
  try {
    getRelayClient().disconnect();
  } catch {
    // ignore
  }

  await wipeAllPqRatchetSessions(options.pqConversationIds);

  const purge = await executeDuressPurge({
    exitAfterPurge: options.exitAfterPurge,
  });

  await wipeStoredIdentity().catch(() => undefined);

  let remotePurge: RemotePurgeResult | undefined;
  if (options.remotePurge) {
    remotePurge = await signalRemotePurge(options.remotePurge);
  }

  return { ...purge, remotePurge };
}
