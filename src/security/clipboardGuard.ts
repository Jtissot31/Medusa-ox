import { Platform, type TextStyle } from 'react-native';

/**
 * Clipboard write (`expo-clipboard` setString / empty scrub) triggers the
 * Android 13+ system toast (“Copié” / “Copied”). Never write to the clipboard
 * just to clear it — that toast is the bug users hit on composer focus.
 *
 * Chat paste is blocked by construction (no system TextInput on the secure
 * composer). Selection/copy is blocked via {@link noSelectTextStyle} and
 * {@link clipboardGuardHandlers}.
 */

/** Block native/web text selection on message & composer surfaces. */
export const noSelectTextStyle: TextStyle =
  Platform.OS === 'web'
    ? ({ userSelect: 'none' } as TextStyle)
    : {};

type ClipboardGuardEvent = { preventDefault: () => void };

export type ClipboardGuardHandlers = {
  onCopy?: (e: ClipboardGuardEvent) => void;
  onCut?: (e: ClipboardGuardEvent) => void;
  onPaste?: (e: ClipboardGuardEvent) => void;
  onContextMenu?: (e: ClipboardGuardEvent) => void;
};

function blockClipboardEvent(e: ClipboardGuardEvent) {
  e.preventDefault();
}

/** Web: swallow copy / cut / paste / context-menu in a chat subtree. */
export function clipboardGuardHandlers(): ClipboardGuardHandlers {
  if (Platform.OS !== 'web') {
    return {};
  }
  return {
    onCopy: blockClipboardEvent,
    onCut: blockClipboardEvent,
    onPaste: blockClipboardEvent,
    onContextMenu: blockClipboardEvent,
  };
}
