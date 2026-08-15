/**
 * In-app OX- alias pad formatting (numpad / letter pad).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  appendOxPadKey,
  backspaceOxPad,
  extractOxDigits,
  formatNumericOxAlias,
  isNumericOxDraft,
} from '../src/keyboard/oxAliasPad';
import { normalizeOxAlias } from '../src/crypto/alias/AliasManager';

describe('oxAliasPad', () => {
  it('formats numeric OX-XXX-XXX as digits are typed', () => {
    let draft = '';
    for (const d of '849204') {
      draft = appendOxPadKey(draft, d, 'numeric');
    }
    assert.equal(draft, 'OX-849-204');
    assert.equal(normalizeOxAlias(draft), 'OX-849-204');
  });

  it('backspaces numeric drafts by digit, not by dash', () => {
    let draft = 'OX-849-204';
    draft = backspaceOxPad(draft, 'numeric');
    assert.equal(draft, 'OX-849-20');
    assert.equal(normalizeOxAlias(draft), null);
    draft = backspaceOxPad(draft, 'numeric');
    assert.equal(extractOxDigits(draft), '8492');
  });

  it('detects numeric vs custom drafts', () => {
    assert.equal(isNumericOxDraft(''), true);
    assert.equal(isNumericOxDraft('OX-849-204'), true);
    assert.equal(isNumericOxDraft('OX-VIP-99'), false);
  });

  it('formatNumericOxAlias pads segments', () => {
    assert.equal(formatNumericOxAlias('849'), 'OX-849');
    assert.equal(formatNumericOxAlias('849204'), 'OX-849-204');
  });
});
