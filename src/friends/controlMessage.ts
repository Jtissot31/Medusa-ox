import {
  FRIEND_CONTROL_PREFIX,
  type FriendControlPayload,
} from './types';

export function encodeFriendControl(payload: FriendControlPayload): string {
  return `${FRIEND_CONTROL_PREFIX}${JSON.stringify(payload)}`;
}

export function parseFriendControl(body: string): FriendControlPayload | null {
  if (!body.startsWith(FRIEND_CONTROL_PREFIX)) {
    return null;
  }
  try {
    const parsed = JSON.parse(
      body.slice(FRIEND_CONTROL_PREFIX.length),
    ) as Partial<FriendControlPayload>;
    if (
      parsed?.t === 'request' ||
      parsed?.t === 'accept' ||
      parsed?.t === 'refuse'
    ) {
      return { t: parsed.t };
    }
    return null;
  } catch {
    return null;
  }
}

export function isFriendControlMessage(body: string): boolean {
  return parseFriendControl(body) != null;
}

export function friendControlDisplayLabel(body: string): string | null {
  const parsed = parseFriendControl(body);
  if (!parsed) {
    return null;
  }
  if (parsed.t === 'request') {
    return 'Demande de contact';
  }
  if (parsed.t === 'accept') {
    return 'Demande de contact acceptée';
  }
  return 'Demande de contact ignorée';
}
