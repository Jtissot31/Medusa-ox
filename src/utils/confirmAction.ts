import { Alert, Platform } from 'react-native';

/**
 * Confirm dialog that works on native (Alert.alert) and web (window.confirm).
 * RN Web's Alert.alert is effectively a no-op — reset / destructive flows must
 * use this helper (or an in-UI modal) on web.
 */
export function confirmAction(
  title: string,
  message: string,
  options: {
    confirmLabel: string;
    cancelLabel?: string;
    destructive?: boolean;
  },
  onConfirm: () => void,
): void {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    const ok = window.confirm(`${title}\n\n${message}`);
    if (ok) onConfirm();
    return;
  }

  Alert.alert(title, message, [
    { text: options.cancelLabel ?? 'Annuler', style: 'cancel' },
    {
      text: options.confirmLabel,
      style: options.destructive ? 'destructive' : 'default',
      onPress: onConfirm,
    },
  ]);
}
