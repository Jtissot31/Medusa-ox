/**
 * Quick onion wrap → WS forward → delivery smoke test (Node).
 */
import { gcm } from '@noble/ciphers/aes.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { randomBytes } from 'node:crypto';
import WebSocket from 'ws';

const ONION_INFO = new TextEncoder().encode('MEDUSA-OX-ONION-v1');
const utf8 = (t) => new TextEncoder().encode(t);
const hex = (b) => Buffer.from(b).toString('hex');

async function sealLayer(plain, hopPkHex) {
  const ephSecret = randomBytes(32);
  const ephPublic = x25519.getPublicKey(ephSecret);
  const shared = x25519.getSharedSecret(ephSecret, Buffer.from(hopPkHex, 'hex'));
  const key = hkdf(sha256, shared, undefined, ONION_INFO, 32);
  const nonce = randomBytes(12);
  const aes = gcm(key, nonce);
  const ciphertext = aes.encrypt(utf8(JSON.stringify(plain)));
  return {
    ephX25519PublicKeyHex: hex(ephPublic),
    nonceHex: hex(nonce),
    ciphertextHex: hex(ciphertext),
  };
}

const dir = await (await fetch('http://127.0.0.1:8787/directory')).json();
const entry = dir.nodes.find((n) => n.role === 'entry');
const middle = dir.nodes.find((n) => n.role === 'middle');
const exit = dir.nodes.find((n) => n.role === 'exit');

const recipient =
  'aabbccddeeff00112233445566778899aabbccddeeff00112233445566778899';
const envelope = {
  v: 1,
  conversationId: 'smoke',
  senderFingerprint: '11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff',
  kind: 'dm',
  ciphertextHex: '00',
  nonceHex: '000000000000000000000000',
  createdAt: Date.now(),
};

const exitCell = await sealLayer(
  { v: 1, nextNodeId: null, recipientFingerprint: recipient, payload: JSON.stringify(envelope) },
  exit.x25519PublicKeyHex,
);
const middleCell = await sealLayer(
  { v: 1, nextNodeId: exit.id, recipientFingerprint: null, payload: JSON.stringify(exitCell) },
  middle.x25519PublicKeyHex,
);
const entryCell = await sealLayer(
  { v: 1, nextNodeId: middle.id, recipientFingerprint: null, payload: JSON.stringify(middleCell) },
  entry.x25519PublicKeyHex,
);

const ws = new WebSocket('ws://127.0.0.1:8787/ws');
await new Promise((resolve, reject) => {
  ws.on('open', resolve);
  ws.on('error', reject);
});

let gotDelivery = false;
ws.on('message', (raw) => {
  const msg = JSON.parse(String(raw));
  if (msg.type === 'forward_ack') {
    console.log('forward_ack hops:', msg.hops.join(' → '));
  }
  if (msg.type === 'delivery') {
    gotDelivery = true;
    console.log('delivery blobs:', msg.blobs.length);
    const env = JSON.parse(msg.blobs[0].sealedEnvelopeJson);
    console.log('envelope conversationId:', env.conversationId);
    ws.close();
  }
  if (msg.type === 'subscribed') {
    ws.send(JSON.stringify({ type: 'onion_forward', cell: entryCell }));
  }
});

ws.send(JSON.stringify({ type: 'subscribe', fingerprint: recipient }));

await new Promise((r) => setTimeout(r, 2000));
if (!gotDelivery) {
  console.error('FAIL: no delivery');
  process.exit(1);
}
console.log('OK smoke onion');
process.exit(0);
