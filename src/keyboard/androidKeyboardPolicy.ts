import { Platform } from 'react-native';

/**
 * Hook points for blocking third-party soft keyboards (Android IME).
 *
 * Expo Go / managed JS cannot whitelist IMEs. Full enforcement needs a
 * development build + native module (InputMethodManager / Device Policy) or
 * an enterprise Device Owner profile.
 *
 * Phase 2 mitigations (always on for sensitive fields):
 * 1. `showSoftInputOnFocus={false}` — system IME never opens
 * 2. In-app SecureKeyboard only (no TextInput → no paste menu)
 * 3. No clipboard write/scrub on focus (Android toasts “Copié” on setString)
 * 4. Cadence guard against injection
 */
export type SecureImePolicy = {
  platform: typeof Platform.OS;
  systemImeSuppressed: boolean;
  thirdPartyImeBlocked: boolean;
  notes: string;
};

export function getSecureImePolicy(): SecureImePolicy {
  if (Platform.OS === 'android') {
    return {
      platform: 'android',
      systemImeSuppressed: true,
      thirdPartyImeBlocked: false,
      notes:
        'IME système masqué (showSoftInputOnFocus=false). Blocage IME tiers : build natif / Device Policy uniquement.',
    };
  }
  if (Platform.OS === 'ios') {
    return {
      platform: 'ios',
      systemImeSuppressed: true,
      thirdPartyImeBlocked: true,
      notes:
        'Clavier custom exclusif ; iOS n’injecte pas d’IME tiers dans l’app quand le soft input est désactivé.',
    };
  }
  return {
    platform: Platform.OS,
    systemImeSuppressed: false,
    thirdPartyImeBlocked: false,
    notes: 'Surface non sécurisée (web) — ne pas saisir de secrets.',
  };
}

/**
 * Call before mounting a sensitive field. Currently documents policy;
 * reserved for future native IME-pinning module.
 */
export function prepareSecureInputSurface(): SecureImePolicy {
  return getSecureImePolicy();
}
