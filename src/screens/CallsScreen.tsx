import { FlatList, StyleSheet, Text, View } from 'react-native';

import { TgChatRow } from '../components/shell';
import { colors, space, typography } from '../constants/theme';

export type CallContact = {
  conversationId: string;
  peerFingerprint: string;
  displayName: string;
  seed: string;
};

export type CallsScreenProps = {
  contacts: CallContact[];
  onContactPress: (contact: CallContact) => void;
  onScanQr?: () => void;
  /** Extra bottom padding so list clears the floating tab bar. */
  bottomInset?: number;
};

export function CallsScreen({
  contacts,
  onContactPress,
  onScanQr,
  bottomInset = 96,
}: CallsScreenProps) {
  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Text style={styles.brand}>Appels</Text>
      </View>

      <FlatList
        data={contacts}
        keyExtractor={(item) => item.conversationId}
        contentContainerStyle={
          contacts.length === 0
            ? [styles.emptyList, { paddingBottom: bottomInset }]
            : [styles.listContent, { paddingBottom: bottomInset }]
        }
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>Aucun ami à appeler</Text>
            <Text style={styles.emptySub}>
              Scannez un QR, ouvrez la discussion, puis acceptez-vous mutuellement
              en amis pour lancer un appel audio chiffré.
            </Text>
            {onScanQr ? (
              <Text style={styles.emptyHint} onPress={onScanQr}>
                Scanner un QR →
              </Text>
            ) : null}
          </View>
        }
        renderItem={({ item }) => (
          <TgChatRow
            variant="card"
            title={item.displayName}
            preview="Appel audio chiffré"
            timeLabel=""
            seed={item.seed}
            onPress={() => onContactPress(item)}
          />
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.md,
  },
  brand: {
    color: colors.text,
    fontSize: typography.size.xl,
    fontFamily: typography.fontFamilyHeavy,
    letterSpacing: -0.4,
  },
  listContent: {
    paddingTop: space.xs,
  },
  emptyList: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: space.xl,
  },
  emptyBox: {
    alignItems: 'center',
    gap: space.sm,
  },
  emptyTitle: {
    color: colors.text,
    fontSize: typography.body,
    fontFamily: typography.fontFamilySemi,
  },
  emptySub: {
    color: colors.textMuted,
    fontSize: typography.meta,
    fontFamily: typography.fontFamily,
    textAlign: 'center',
  },
  emptyHint: {
    color: colors.primary,
    fontSize: typography.meta,
    fontFamily: typography.fontFamilyMedium,
    marginTop: space.sm,
  },
});
