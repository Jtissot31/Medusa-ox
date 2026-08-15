/**
 * Train & Wagons — ObfuscatedTransport pack/unpack + queue behavior.
 * Stubs react-native / expo-crypto for Node (see register-rn-stubs).
 */
import './register-rn-stubs.ts';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import '../src/crypto/polyfill';

import { bytesToHex, utf8, wipeBytes } from '../src/crypto/bytes';
import {
  defaultWagonKey,
  ObfuscatedTransport,
  packWagon,
  TRAIN_FOREGROUND_MS,
  unpackWagon,
  unpackWagonHex,
  WAGON_MAX_PAYLOAD,
  WAGON_SIZE,
} from '../src/network/ObfuscatedTransport';
import {
  packWagon as relayPackWagon,
  unpackWagon as relayUnpackWagon,
  WAGON_SIZE as RELAY_WAGON_SIZE,
} from '../relay/src/wagon.ts';

describe('ObfuscatedTransport wagon crypto', () => {
  it('packs dummy and real wagons at exactly WAGON_SIZE (2048)', async () => {
    const key = defaultWagonKey();
    assert.equal(key.length, 32);
    assert.equal(WAGON_SIZE, 2048);
    assert.equal(TRAIN_FOREGROUND_MS, 500);

    const dummy = await packWagon('dummy', null, key);
    assert.equal(dummy.length, WAGON_SIZE);
    assert.equal(unpackWagon(dummy, key).type, 'dummy');

    const payload = utf8('{"type":"ping"}');
    try {
      const real = await packWagon('real', payload, key);
      assert.equal(real.length, WAGON_SIZE);
      const unpacked = unpackWagon(real, key);
      assert.equal(unpacked.type, 'real');
      assert.ok(unpacked.type === 'real');
      assert.deepEqual(Array.from(unpacked.payload), Array.from(payload));
    } finally {
      wipeBytes(payload);
    }
  });

  it('rejects oversized real payloads', async () => {
    const key = defaultWagonKey();
    const tooBig = new Uint8Array(WAGON_MAX_PAYLOAD + 1);
    await assert.rejects(
      () => packWagon('real', tooBig, key),
      /trop long|Payload/,
    );
  });

  it('hex round-trip matches binary unpack', async () => {
    const key = defaultWagonKey();
    const payload = utf8('wagon-hex');
    try {
      const wagon = await packWagon('real', payload, key);
      const fromHex = unpackWagonHex(bytesToHex(wagon), key);
      assert.equal(fromHex.type, 'real');
      assert.ok(fromHex.type === 'real');
      assert.deepEqual(Array.from(fromHex.payload), Array.from(payload));
    } finally {
      wipeBytes(payload);
    }
  });

  it('interop: client pack decrypts on relay wagon mirror', async () => {
    assert.equal(WAGON_SIZE, RELAY_WAGON_SIZE);
    const key = defaultWagonKey();
    const payload = utf8('cross-impl');
    try {
      const clientWagon = await packWagon('real', payload, key);
      const relayView = relayUnpackWagon(
        Buffer.from(bytesToHex(clientWagon), 'hex'),
      );
      assert.equal(relayView.type, 'real');
      assert.ok(relayView.type === 'real');
      assert.equal(relayView.payload.toString('utf8'), 'cross-impl');

      const relayWagon = relayPackWagon('dummy', null);
      assert.equal(
        unpackWagon(new Uint8Array(relayWagon), key).type,
        'dummy',
      );
    } finally {
      wipeBytes(payload);
    }
  });
});

describe('ObfuscatedTransport queue / metronome', () => {
  it('enqueue rejects payloads larger than WAGON_MAX_PAYLOAD', () => {
    const t = new ObfuscatedTransport({ autoStart: false });
    try {
      assert.equal(t.enqueue(new Uint8Array(WAGON_MAX_PAYLOAD)), true);
      assert.equal(t.getQueueDepth(), 1);
      assert.equal(t.enqueue(new Uint8Array(WAGON_MAX_PAYLOAD + 1)), false);
      assert.equal(t.getQueueDepth(), 1);
    } finally {
      t.dispose();
    }
  });

  it('beat packs real payload from queue then dummy when empty', async () => {
    const frames: string[] = [];
    const t = new ObfuscatedTransport({
      autoStart: false,
      foregroundIntervalMs: 25,
      onWagon: (hex) => {
        frames.push(hex);
        return true;
      },
    });
    try {
      assert.equal(t.enqueueText('first-real'), true);
      t.start();
      await new Promise<void>((resolve, reject) => {
        const deadline = Date.now() + 2000;
        const tick = () => {
          if (frames.length >= 2) {
            resolve();
            return;
          }
          if (Date.now() > deadline) {
            reject(new Error(`expected ≥2 beats, got ${frames.length}`));
            return;
          }
          setTimeout(tick, 15);
        };
        tick();
      });
      assert.ok(t.getBeatsSent() >= 2);
      const key = defaultWagonKey();
      const first = unpackWagonHex(frames[0]!, key);
      assert.equal(first.type, 'real');
      assert.ok(first.type === 'real');
      assert.equal(new TextDecoder().decode(first.payload), 'first-real');
      const second = unpackWagonHex(frames[1]!, key);
      assert.equal(second.type, 'dummy');
    } finally {
      t.dispose();
    }
  });

  it('onWagon false increments beatsDropped', async () => {
    const t = new ObfuscatedTransport({
      autoStart: false,
      foregroundIntervalMs: 20,
      onWagon: () => false,
    });
    try {
      t.start();
      await new Promise<void>((resolve, reject) => {
        const deadline = Date.now() + 2000;
        const tick = () => {
          if (t.getBeatsDropped() >= 1) {
            resolve();
            return;
          }
          if (Date.now() > deadline) {
            reject(new Error('no dropped beat'));
            return;
          }
          setTimeout(tick, 15);
        };
        tick();
      });
      assert.equal(t.getBeatsSent(), 0);
      assert.ok(t.getBeatsDropped() >= 1);
    } finally {
      t.dispose();
    }
  });
});
