/**
 * Scrambled keypad digit permutation.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { shuffleNumpadDigits } from '../src/keyboard/numpadLayout';

describe('shuffleNumpadDigits', () => {
  it('returns a permutation of 0–9', () => {
    const out = shuffleNumpadDigits(() => 0.5);
    assert.equal(out.length, 10);
    assert.deepEqual(
      [...out].sort(),
      ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'],
    );
  });

  it('can differ from classic phone order', () => {
    let seq = 0;
    const random = () => {
      seq += 1;
      return (seq % 10) / 10;
    };
    const out = shuffleNumpadDigits(random);
    const classic = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];
    assert.notEqual(out.join(''), classic.join(''));
  });
});
