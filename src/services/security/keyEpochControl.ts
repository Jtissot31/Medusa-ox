/**
 * Lightweight E2E control body announcing a DM session-key epoch bump.
 * Encrypted like any other DM; does not alter contacts or message history.
 */
export const KEY_EPOCH_CONTROL_PREFIX = 'OXKEYEPOCH:1:';

export type KeyEpochControlPayload = {
  t: 'epoch';
  epoch: number;
};

export function encodeKeyEpochControl(epoch: number): string {
  const payload: KeyEpochControlPayload = {
    t: 'epoch',
    epoch: Math.max(0, Math.floor(epoch)),
  };
  return `${KEY_EPOCH_CONTROL_PREFIX}${JSON.stringify(payload)}`;
}

export function parseKeyEpochControl(body: string): KeyEpochControlPayload | null {
  if (!body.startsWith(KEY_EPOCH_CONTROL_PREFIX)) {
    return null;
  }
  try {
    const parsed = JSON.parse(
      body.slice(KEY_EPOCH_CONTROL_PREFIX.length),
    ) as Partial<KeyEpochControlPayload>;
    if (
      parsed?.t === 'epoch' &&
      typeof parsed.epoch === 'number' &&
      Number.isFinite(parsed.epoch) &&
      parsed.epoch >= 0
    ) {
      return { t: 'epoch', epoch: Math.floor(parsed.epoch) };
    }
    return null;
  } catch {
    return null;
  }
}

export function isKeyEpochControlMessage(body: string): boolean {
  return parseKeyEpochControl(body) != null;
}
