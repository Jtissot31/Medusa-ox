/**
 * Alias draft helpers for the in-app pads.
 * Numeric OX-XXX-XXX (SecureAliasField) is auto-prefixed and dashed.
 * Letter mode remains for other callers that append custom drafts.
 */

export const OX_ALIAS_MAX_LEN = 20;
export const OX_NUMERIC_DIGIT_MAX = 6;

export type OxPadMode = 'numeric' | 'letters';

function stripOxPrefix(s: string): string {
  if (s.startsWith('OX-')) {
    return s.slice(3);
  }
  if (s.startsWith('OX')) {
    return s.slice(2).replace(/^-/, '');
  }
  return s;
}

/** True when the draft is empty or digits/dashes only (auto-format applies). */
export function isNumericOxDraft(value: string): boolean {
  const s = value.trim().toUpperCase();
  if (!s) {
    return true;
  }
  const rest = stripOxPrefix(s);
  return rest === '' || /^[\d-]+$/.test(rest);
}

export function extractOxDigits(value: string): string {
  return stripOxPrefix(value.trim().toUpperCase())
    .replace(/\D/g, '')
    .slice(0, OX_NUMERIC_DIGIT_MAX);
}

export function formatNumericOxAlias(digits: string): string {
  const d = digits.replace(/\D/g, '').slice(0, OX_NUMERIC_DIGIT_MAX);
  if (!d) {
    return '';
  }
  if (d.length <= 3) {
    return `OX-${d}`;
  }
  return `OX-${d.slice(0, 3)}-${d.slice(3)}`;
}

function ensureOxPrefix(value: string): string {
  const s = value.toUpperCase().replace(/\s+/g, '');
  if (!s) {
    return '';
  }
  if (s === 'O' || s === 'OX' || s === 'OX-') {
    return 'OX-';
  }
  if (s.startsWith('OX-')) {
    return s.slice(0, OX_ALIAS_MAX_LEN);
  }
  if (s.startsWith('OX')) {
    return `OX-${s.slice(2).replace(/^-/, '')}`.slice(0, OX_ALIAS_MAX_LEN);
  }
  return `OX-${s}`.slice(0, OX_ALIAS_MAX_LEN);
}

/** Append a digit, letter, or dash from the virtual pads. */
export function appendOxPadKey(
  current: string,
  key: string,
  mode: OxPadMode,
): string {
  if (mode === 'numeric' && /^\d$/.test(key)) {
    if (isNumericOxDraft(current)) {
      return formatNumericOxAlias(extractOxDigits(current) + key);
    }
    return ensureOxPrefix(current + key);
  }

  if (mode === 'numeric' && key === '-') {
    return current;
  }

  if (key === '-' || /^[a-zA-Z0-9]$/.test(key)) {
    const ch = key.toUpperCase();
    if (!current) {
      if (ch === 'O' || ch === 'X' || ch === '-') {
        return 'OX-';
      }
      return `OX-${ch}`;
    }
    const next = current.toUpperCase();
    if (next === 'OX-' && ch === '-') {
      return next;
    }
    return ensureOxPrefix(next + ch);
  }

  return current;
}

export function backspaceOxPad(current: string, mode: OxPadMode): string {
  if (!current) {
    return '';
  }
  if (mode === 'numeric' && isNumericOxDraft(current)) {
    return formatNumericOxAlias(extractOxDigits(current).slice(0, -1));
  }
  const trimmed = current.slice(0, -1);
  if (!trimmed || trimmed === 'O' || trimmed === 'OX' || trimmed === 'OX-') {
    return '';
  }
  return trimmed;
}
