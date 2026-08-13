import { StyleSheet, View } from 'react-native';

import { IncomingCallHost } from '../components/call/IncomingCallHost';
import type { VaultBackend } from '../conversations';

import { ConversationsHub } from './ConversationsHub';

export type VaultOpenPanelProps = {
  fingerprint: string;
  vaultBackend: VaultBackend;
  screenNativeReady: boolean;
  onSessionLocked: () => void;
};

/** Open vault shell — chats hub only (no Conversations/Clavier toggle above the title). */
export function VaultOpenPanel({
  fingerprint: _fingerprint,
  vaultBackend,
  screenNativeReady,
  onSessionLocked,
}: VaultOpenPanelProps) {
  return (
    <View style={styles.panel}>
      <ConversationsHub
        vaultBackend={vaultBackend}
        screenNativeReady={screenNativeReady}
        onSessionLocked={onSessionLocked}
      />
      <IncomingCallHost />
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    flex: 1,
  },
});
