/**
 * MEDUSA OX Phase 4 — local 3-hop onion relay (entry / middle / exit).
 * WebSocket transport only. Store-and-forward sealed blobs. ZERO TELECOM.
 */
import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import Fastify from 'fastify';
import os from 'node:os';

import {
  ALIAS_SERVER_SALT,
  aliasRegistryStats,
  deleteBlindIndex,
  isAliasMailboxActive,
  registerBlindIndex,
  regenerateBlindIndex,
  toggleBlindIndex,
} from './aliasRegistry.js';
import { enqueueSealed, drainMailbox, peekMailboxCount } from './mailbox.js';
import { normalizeRelayFingerprint } from './fingerprint.js';
import { getNode, getNodeByRole, publicDirectory, RELAY_NODES } from './keys.js';
import {
  isSealedOnionCell,
  unwrapOnionLayer,
  type SealedOnionCell,
} from './onion.js';
import { unpackWagonHex } from './wagon.js';

const PORT = Number(process.env.OX_RELAY_PORT ?? 8787);
/** Bind all interfaces so Expo Go on LAN can reach the relay. */
const HOST = process.env.OX_RELAY_HOST ?? '0.0.0.0';

function detectLanHost(): string {
  const ifaces = os.networkInterfaces();
  for (const infos of Object.values(ifaces)) {
    if (!infos) {
      continue;
    }
    for (const info of infos) {
      const family = String(info.family);
      if ((family === 'IPv4' || family === '4') && !info.internal) {
        return info.address;
      }
    }
  }
  return '127.0.0.1';
}

/** Host advertised in /directory (LAN IP for Expo Go on device). */
const ADVERTISE_HOST =
  process.env.OX_RELAY_ADVERTISE_HOST?.trim() || detectLanHost();

type ClientMsg =
  | { type: 'subscribe'; fingerprint: string; blindIndexes?: string[] }
  | { type: 'onion_forward'; cell: SealedOnionCell }
  | { type: 'call_signal'; to: string; ciphertextHex: string; nonceHex: string }
  | { type: 'wagon_frame'; wagonHex: string }
  | { type: 'ping' };

type SubSocket = {
  send: (data: string) => void;
  /** Mailbox keys: network fingerprint and/or alias blind indexes. */
  keys: Set<string>;
};

const subscribers = new Map<string, Set<SubSocket>>();

function subscribeKey(key: string, sock: SubSocket): void {
  sock.keys.add(key);
  let set = subscribers.get(key);
  if (!set) {
    set = new Set();
    subscribers.set(key, set);
  }
  set.add(sock);
}

function unsubscribeAll(sock: SubSocket): void {
  for (const key of sock.keys) {
    const set = subscribers.get(key);
    if (!set) {
      continue;
    }
    set.delete(sock);
    if (set.size === 0) {
      subscribers.delete(key);
    }
  }
  sock.keys.clear();
}

function pushDeliveries(fp: string): void {
  const blobs = drainMailbox(fp);
  if (blobs.length === 0) {
    return;
  }
  const set = subscribers.get(fp);
  if (!set || set.size === 0) {
    for (const b of blobs) {
      enqueueSealed(b.recipientFingerprint, b.sealedEnvelopeJson);
    }
    return;
  }

  const messageBlobs: typeof blobs = [];

  for (const b of blobs) {
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(b.sealedEnvelopeJson) as Record<string, unknown>;
    } catch {
      messageBlobs.push(b);
      continue;
    }
    if (
      parsed?.kind === 'call_signal' &&
      typeof parsed.ciphertextHex === 'string' &&
      typeof parsed.nonceHex === 'string'
    ) {
      const signalPayload = JSON.stringify({
        type: 'call_signal',
        ciphertextHex: parsed.ciphertextHex,
        nonceHex: parsed.nonceHex,
      });
      for (const sock of set) {
        sock.send(signalPayload);
      }
      continue;
    }
    messageBlobs.push(b);
  }

  if (messageBlobs.length === 0) {
    return;
  }

  const payload = JSON.stringify({
    type: 'delivery',
    blobs: messageBlobs.map((b) => ({
      id: b.id,
      sealedEnvelopeJson: b.sealedEnvelopeJson,
      receivedAt: b.receivedAt,
    })),
  });
  for (const sock of set) {
    sock.send(payload);
  }
}

/**
 * Simulate entry → middle → exit unwrap chain in-process.
 * Relays only see onion layers + opaque sealed envelope at exit.
 */
function processOnionCircuit(entryCell: SealedOnionCell): {
  recipientFingerprint: string;
  sealedEnvelopeJson: string;
  hops: string[];
} {
  const entry = getNodeByRole('entry');
  const middle = getNodeByRole('middle');
  const exit = getNodeByRole('exit');

  const afterEntry = unwrapOnionLayer(entryCell, entry.secretKey);
  if (afterEntry.nextNodeId !== middle.id) {
    throw new Error(`Circuit invalide après entry (attendu ${middle.id}).`);
  }
  const middleCell = JSON.parse(afterEntry.payload) as unknown;
  if (!isSealedOnionCell(middleCell)) {
    throw new Error('Cellule middle invalide.');
  }

  const afterMiddle = unwrapOnionLayer(middleCell, middle.secretKey);
  if (afterMiddle.nextNodeId !== exit.id) {
    throw new Error(`Circuit invalide après middle (attendu ${exit.id}).`);
  }
  const exitCell = JSON.parse(afterMiddle.payload) as unknown;
  if (!isSealedOnionCell(exitCell)) {
    throw new Error('Cellule exit invalide.');
  }

  const afterExit = unwrapOnionLayer(exitCell, exit.secretKey);
  if (afterExit.nextNodeId !== null || !afterExit.recipientFingerprint) {
    throw new Error('Couche exit: destinataire manquant.');
  }

  return {
    recipientFingerprint: afterExit.recipientFingerprint,
    sealedEnvelopeJson: afterExit.payload,
    hops: [entry.id, middle.id, exit.id],
  };
}

function mailboxKeyFromOnion(recipientFingerprint: string): string {
  return (
    normalizeRelayFingerprint(recipientFingerprint) ??
    recipientFingerprint.toLowerCase()
  );
}

/**
 * Store-and-forward to a fingerprint or ACTIVE alias mailbox.
 * PAUSED (Ghost Mode) aliases: still ACK the onion, but do not enqueue —
 * same observable result as an empty mailbox (does not leak paused vs missing).
 */
function deliverOnionResult(
  sock: { send: (data: string) => void },
  result: {
    recipientFingerprint: string;
    sealedEnvelopeJson: string;
    hops: string[];
  },
): string {
  const recipientFp = mailboxKeyFromOnion(result.recipientFingerprint);
  const active = isAliasMailboxActive(recipientFp);
  if (active) {
    enqueueSealed(recipientFp, result.sealedEnvelopeJson);
  }
  sock.send(
    JSON.stringify({
      type: 'forward_ack',
      hops: result.hops,
    }),
  );
  if (active) {
    pushDeliveries(recipientFp);
  }
  return recipientFp;
}

async function main(): Promise<void> {
  const app = Fastify({ logger: true });
  await app.register(cors, { origin: true });
  await app.register(websocket);

  app.get('/health', async () => ({
    ok: true,
    service: 'medusa-ox-relay',
    hops: 3,
    nodes: RELAY_NODES.map((n) => ({ id: n.id, role: n.role })),
  }));

  app.get('/directory', async () => publicDirectory(ADVERTISE_HOST, PORT));

  /**
   * Opaque media ciphertext staging — ZERO knowledge of MediaKey.
   * Clients PUT ciphertext blobs; peers GET by id. Keys travel only in E2EE chat.
   */
  const mediaBlobs = new Map<string, Buffer>();
  const MEDIA_BLOB_MAX = 90 * 1024 * 1024;

  app.addContentTypeParser(
    'application/octet-stream',
    { parseAs: 'buffer' },
    (_req, body, done) => {
      done(null, body);
    },
  );

  app.put('/media-blobs/:id', async (req, reply) => {
    const id = String((req.params as { id?: string }).id ?? '').trim();
    if (!id || id.length > 128 || !/^[a-zA-Z0-9._-]+$/.test(id)) {
      return reply.code(400).send({ ok: false, error: 'id invalide' });
    }
    const raw = req.body;
    const buf = Buffer.isBuffer(raw)
      ? raw
      : raw instanceof Uint8Array
        ? Buffer.from(raw)
        : null;
    if (!buf || !buf.byteLength) {
      return reply.code(400).send({ ok: false, error: 'corps vide' });
    }
    if (buf.byteLength > MEDIA_BLOB_MAX) {
      return reply.code(413).send({ ok: false, error: 'blob trop volumineux' });
    }
    mediaBlobs.set(id, buf);
    return { ok: true, id, bytes: buf.byteLength };
  });

  app.get('/media-blobs/:id', async (req, reply) => {
    const id = String((req.params as { id?: string }).id ?? '').trim();
    const blob = mediaBlobs.get(id);
    if (!blob) {
      return reply.code(404).send({ ok: false, error: 'introuvable' });
    }
    return reply
      .type('application/octet-stream')
      .header('Cache-Control', 'no-store')
      .send(blob);
  });

  /** Module D — signalement volontaire (stub). Bannissement par K_pub uniquement. */
  const moderationReports: Array<Record<string, unknown>> = [];
  const bannedFingerprints = new Set<string>();

  app.post('/moderation/report', async (req, reply) => {
    const body = req.body as {
      reporterFingerprint?: string;
      reportedFingerprint?: string;
      conversationId?: string;
      messageId?: string;
      messageBody?: string;
      reason?: string;
    };
    if (
      typeof body?.reportedFingerprint !== 'string' ||
      typeof body?.messageBody !== 'string' ||
      typeof body?.reason !== 'string'
    ) {
      return reply.code(400).send({
        ok: false,
        error: 'Champs requis: reportedFingerprint, messageBody, reason',
      });
    }
    const reportId = `rpt_${Date.now().toString(36)}_${Math.random()
      .toString(36)
      .slice(2, 8)}`;
    const entry = {
      reportId,
      ...body,
      receivedAt: Date.now(),
    };
    moderationReports.push(entry);
    app.log.info(
      {
        reportId,
        reported: String(body.reportedFingerprint).slice(0, 12),
        reason: body.reason,
      },
      'moderation report (K_pub only — no real identity)',
    );
    return { ok: true, reportId, stored: moderationReports.length };
  });

  app.get('/moderation/banned', async () => ({
    fingerprints: [...bannedFingerprints],
  }));

  app.post('/moderation/ban', async (req, reply) => {
    const body = req.body as { fingerprint?: string };
    if (typeof body?.fingerprint !== 'string') {
      return reply.code(400).send({ ok: false, error: 'fingerprint requis' });
    }
    const fp = body.fingerprint.toLowerCase().replace(/^ox:/, '');
    bannedFingerprints.add(fp);
    return { ok: true, fingerprint: fp };
  });

  /** OX- alias blind-index registry — plaintext alias never stored. */
  app.get('/alias/salt', async () => ({
    ok: true,
    salt: ALIAS_SERVER_SALT,
  }));

  app.get('/alias/stats', async () => ({
    ok: true,
    ...aliasRegistryStats(),
  }));

  app.post('/alias/register', async (req, reply) => {
    const body = req.body as {
      blindIndex?: string;
      ed25519PublicKeyHex?: string;
      signatureHex?: string;
      status?: 'ACTIVE' | 'PAUSED';
    };
    if (
      typeof body?.blindIndex !== 'string' ||
      typeof body?.ed25519PublicKeyHex !== 'string' ||
      typeof body?.signatureHex !== 'string'
    ) {
      return reply.code(400).send({
        ok: false,
        error: 'blindIndex, ed25519PublicKeyHex, signatureHex requis',
      });
    }
    const status = body.status === 'PAUSED' ? 'PAUSED' : 'ACTIVE';
    try {
      const entry = registerBlindIndex({
        blindIndex: body.blindIndex,
        ed25519PublicKeyHex: body.ed25519PublicKeyHex,
        signatureHex: body.signatureHex,
        status,
      });
      return {
        ok: true,
        blindIndex: entry.blindIndex,
        pendingBoxId: entry.pendingBoxId,
        status: entry.status,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return reply.code(403).send({ ok: false, error: message });
    }
  });

  app.post('/alias/toggle', async (req, reply) => {
    const body = req.body as {
      blindIndex?: string;
      ed25519PublicKeyHex?: string;
      signatureHex?: string;
      status?: 'ACTIVE' | 'PAUSED';
    };
    if (
      typeof body?.blindIndex !== 'string' ||
      typeof body?.ed25519PublicKeyHex !== 'string' ||
      typeof body?.signatureHex !== 'string' ||
      (body.status !== 'ACTIVE' && body.status !== 'PAUSED')
    ) {
      return reply.code(400).send({
        ok: false,
        error: 'blindIndex, ed25519PublicKeyHex, signatureHex, status requis',
      });
    }
    try {
      const entry = toggleBlindIndex({
        blindIndex: body.blindIndex,
        ed25519PublicKeyHex: body.ed25519PublicKeyHex,
        signatureHex: body.signatureHex,
        status: body.status,
      });
      return {
        ok: true,
        blindIndex: entry.blindIndex,
        pendingBoxId: entry.pendingBoxId,
        status: entry.status,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return reply.code(403).send({ ok: false, error: message });
    }
  });

  app.post('/alias/regenerate', async (req, reply) => {
    const body = req.body as {
      oldBlindIndex?: string;
      newBlindIndex?: string;
      ed25519PublicKeyHex?: string;
      signatureHex?: string;
      status?: 'ACTIVE' | 'PAUSED';
    };
    if (
      typeof body?.oldBlindIndex !== 'string' ||
      typeof body?.newBlindIndex !== 'string' ||
      typeof body?.ed25519PublicKeyHex !== 'string' ||
      typeof body?.signatureHex !== 'string'
    ) {
      return reply.code(400).send({
        ok: false,
        error:
          'oldBlindIndex, newBlindIndex, ed25519PublicKeyHex, signatureHex requis',
      });
    }
    try {
      const entry = regenerateBlindIndex({
        oldBlindIndex: body.oldBlindIndex,
        newBlindIndex: body.newBlindIndex,
        ed25519PublicKeyHex: body.ed25519PublicKeyHex,
        signatureHex: body.signatureHex,
        status: body.status === 'PAUSED' ? 'PAUSED' : 'ACTIVE',
      });
      return {
        ok: true,
        blindIndex: entry.blindIndex,
        pendingBoxId: entry.pendingBoxId,
        status: entry.status,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return reply.code(403).send({ ok: false, error: message });
    }
  });

  app.post('/alias/delete', async (req, reply) => {
    const body = req.body as {
      blindIndex?: string;
      ed25519PublicKeyHex?: string;
      signatureHex?: string;
    };
    if (
      typeof body?.blindIndex !== 'string' ||
      typeof body?.ed25519PublicKeyHex !== 'string' ||
      typeof body?.signatureHex !== 'string'
    ) {
      return reply.code(400).send({
        ok: false,
        error: 'blindIndex, ed25519PublicKeyHex, signatureHex requis',
      });
    }
    try {
      deleteBlindIndex({
        blindIndex: body.blindIndex,
        ed25519PublicKeyHex: body.ed25519PublicKeyHex,
        signatureHex: body.signatureHex,
      });
      return { ok: true, deleted: body.blindIndex.toLowerCase() };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return reply.code(403).send({ ok: false, error: message });
    }
  });

  app.get('/ws', { websocket: true }, (socket) => {
    const sub: SubSocket = {
      keys: new Set(),
      send: (data) => {
        try {
          socket.send(data);
        } catch {
          /* closed */
        }
      },
    };

    socket.send(
      JSON.stringify({
        type: 'hello',
        directory: publicDirectory(ADVERTISE_HOST, PORT),
      }),
    );

    socket.on('message', (raw: Buffer | ArrayBuffer | Buffer[]) => {
      let msg: ClientMsg;
      try {
        const text =
          typeof raw === 'string'
            ? raw
            : Buffer.isBuffer(raw)
              ? raw.toString('utf8')
              : Array.isArray(raw)
                ? Buffer.concat(raw).toString('utf8')
                : Buffer.from(raw).toString('utf8');
        msg = JSON.parse(text) as ClientMsg;
      } catch {
        socket.send(JSON.stringify({ type: 'error', message: 'JSON invalide.' }));
        return;
      }

      try {
        if (msg.type === 'ping') {
          socket.send(JSON.stringify({ type: 'pong', t: Date.now() }));
          return;
        }

        if (msg.type === 'subscribe') {
          const fp = normalizeRelayFingerprint(msg.fingerprint ?? '');
          if (!fp) {
            socket.send(
              JSON.stringify({ type: 'error', message: 'Fingerprint invalide.' }),
            );
            return;
          }
          const blindIndexes: string[] = [];
          if (Array.isArray(msg.blindIndexes)) {
            for (const rawBi of msg.blindIndexes) {
              if (typeof rawBi !== 'string') {
                continue;
              }
              const bi = normalizeRelayFingerprint(rawBi);
              if (bi) {
                blindIndexes.push(bi);
              }
            }
          }
          unsubscribeAll(sub);
          subscribeKey(fp, sub);
          for (const bi of blindIndexes) {
            subscribeKey(bi, sub);
          }
          const pending =
            peekMailboxCount(fp) +
            blindIndexes.reduce((sum, bi) => sum + peekMailboxCount(bi), 0);
          socket.send(
            JSON.stringify({
              type: 'subscribed',
              fingerprint: fp,
              blindIndexes,
              pending,
            }),
          );
          pushDeliveries(fp);
          for (const bi of blindIndexes) {
            pushDeliveries(bi);
          }
          return;
        }

        if (msg.type === 'onion_forward') {
          if (!isSealedOnionCell(msg.cell)) {
            socket.send(
              JSON.stringify({ type: 'error', message: 'Cellule oignon invalide.' }),
            );
            return;
          }
          const result = processOnionCircuit(msg.cell);
          const recipientFp = deliverOnionResult(socket, result);
          let deliverKind = 'opaque';
          try {
            const parsed = JSON.parse(result.sealedEnvelopeJson) as {
              kind?: string;
            };
            if (typeof parsed?.kind === 'string') {
              deliverKind = parsed.kind;
            }
          } catch {
            /* sealed */
          }
          app.log.info(
            {
              recipient: recipientFp.slice(0, 12),
              kind: deliverKind,
              pending: peekMailboxCount(recipientFp),
              aliasActive: isAliasMailboxActive(recipientFp),
            },
            'onion deliver',
          );
          return;
        }

        if (msg.type === 'call_signal') {
          const to =
            normalizeRelayFingerprint(msg.to ?? '') ??
            msg.to?.toLowerCase?.().replace(/^ox:/, '') ??
            '';
          if (
            typeof msg.to !== 'string' ||
            !/^[0-9a-f]{64}$/i.test(to) ||
            typeof msg.ciphertextHex !== 'string' ||
            typeof msg.nonceHex !== 'string'
          ) {
            socket.send(
              JSON.stringify({ type: 'error', message: 'Signalisation appel invalide.' }),
            );
            return;
          }
          const sealed = JSON.stringify({
            kind: 'call_signal',
            ciphertextHex: msg.ciphertextHex,
            nonceHex: msg.nonceHex,
          });
          enqueueSealed(to, sealed);
          pushDeliveries(to);
          return;
        }

        if (msg.type === 'wagon_frame') {
          if (typeof msg.wagonHex !== 'string') {
            socket.send(
              JSON.stringify({ type: 'error', message: 'Wagon invalide.' }),
            );
            return;
          }
          let unpacked;
          try {
            unpacked = unpackWagonHex(msg.wagonHex);
          } catch (err) {
            const message = err instanceof Error ? err.message : 'Wagon illisible.';
            socket.send(JSON.stringify({ type: 'error', message }));
            return;
          }
          if (unpacked.type === 'dummy') {
            // Inert padding — RAM only, zero disk footprint, no mailbox write.
            return;
          }
          let inner: ClientMsg;
          try {
            inner = JSON.parse(unpacked.payload.toString('utf8')) as ClientMsg;
            unpacked.payload.fill(0);
          } catch {
            unpacked.payload.fill(0);
            socket.send(
              JSON.stringify({ type: 'error', message: 'Wagon payload JSON invalide.' }),
            );
            return;
          }
          if (inner.type === 'wagon_frame') {
            socket.send(
              JSON.stringify({ type: 'error', message: 'Wagon imbriqué refusé.' }),
            );
            return;
          }
          // Re-enter handler logic with the inner control message.
          msg = inner;
          if (msg.type === 'ping') {
            socket.send(JSON.stringify({ type: 'pong', t: Date.now() }));
            return;
          }
          if (msg.type === 'subscribe') {
            const fp = normalizeRelayFingerprint(msg.fingerprint ?? '');
            if (!fp) {
              socket.send(
                JSON.stringify({ type: 'error', message: 'Fingerprint invalide.' }),
              );
              return;
            }
            const blindIndexes: string[] = [];
            if (Array.isArray(msg.blindIndexes)) {
              for (const rawBi of msg.blindIndexes) {
                if (typeof rawBi !== 'string') {
                  continue;
                }
                const bi = normalizeRelayFingerprint(rawBi);
                if (bi) {
                  blindIndexes.push(bi);
                }
              }
            }
            unsubscribeAll(sub);
            subscribeKey(fp, sub);
            for (const bi of blindIndexes) {
              subscribeKey(bi, sub);
            }
            const pending =
              peekMailboxCount(fp) +
              blindIndexes.reduce((sum, bi) => sum + peekMailboxCount(bi), 0);
            socket.send(
              JSON.stringify({
                type: 'subscribed',
                fingerprint: fp,
                blindIndexes,
                pending,
              }),
            );
            pushDeliveries(fp);
            for (const bi of blindIndexes) {
              pushDeliveries(bi);
            }
            return;
          }
          if (msg.type === 'onion_forward') {
            if (!isSealedOnionCell(msg.cell)) {
              socket.send(
                JSON.stringify({
                  type: 'error',
                  message: 'Cellule oignon invalide.',
                }),
              );
              return;
            }
            const result = processOnionCircuit(msg.cell);
            deliverOnionResult(socket, result);
            return;
          }
          if (msg.type === 'call_signal') {
            const to =
              normalizeRelayFingerprint(msg.to ?? '') ??
              msg.to?.toLowerCase?.().replace(/^ox:/, '') ??
              '';
            if (
              typeof msg.to !== 'string' ||
              !/^[0-9a-f]{64}$/i.test(to) ||
              typeof msg.ciphertextHex !== 'string' ||
              typeof msg.nonceHex !== 'string'
            ) {
              socket.send(
                JSON.stringify({
                  type: 'error',
                  message: 'Signalisation appel invalide.',
                }),
              );
              return;
            }
            const sealed = JSON.stringify({
              kind: 'call_signal',
              ciphertextHex: msg.ciphertextHex,
              nonceHex: msg.nonceHex,
            });
            enqueueSealed(to, sealed);
            pushDeliveries(to);
            return;
          }
          socket.send(JSON.stringify({ type: 'error', message: 'Type inconnu.' }));
          return;
        }

        socket.send(JSON.stringify({ type: 'error', message: 'Type inconnu.' }));
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        app.log.warn({ err }, 'ws handler error');
        socket.send(JSON.stringify({ type: 'error', message }));
      }
    });

    socket.on('close', () => {
      unsubscribeAll(sub);
    });
  });

  // Touch getNode so unused-import lint stays clean if tree-shaken oddly.
  void getNode(RELAY_NODES[0]!.id);

  await app.listen({ port: PORT, host: HOST });
  app.log.info(
    `MEDUSA OX relay · 3 hops · bind ${HOST}:${PORT} · advertise ws://${ADVERTISE_HOST}:${PORT}/ws · ZERO TELECOM`,
  );
  if (ADVERTISE_HOST !== '127.0.0.1' && ADVERTISE_HOST !== 'localhost') {
    console.log(
      `[medusa-ox-relay] Expo Go (téléphone) → ws://${ADVERTISE_HOST}:${PORT}/ws`,
    );
  }
  console.log(
    `[medusa-ox-relay] Web / simulateur → ws://127.0.0.1:${PORT}/ws`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
