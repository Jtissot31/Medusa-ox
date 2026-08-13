import { Pressable, StyleSheet, Text, View } from 'react-native';
import { X } from '../icons/lucide';

import { colors, radius, space, typography } from '../../constants/theme';
import {
  connectionLabelFr,
  encryptionLabelFr,
  type RelayConnectionState,
} from '../../network';

type TgConnectionStatusProps = {
  relayState: RelayConnectionState;
  e2eeActive?: boolean;
  dismissible?: boolean;
  onDismiss?: () => void;
};

export function TgConnectionStatus({
  relayState,
  e2eeActive = true,
  dismissible,
  onDismiss,
}: TgConnectionStatusProps) {
  const connected =
    relayState === 'connected' || relayState === 'subscribed';
  const connectionDot =
    relayState === 'connecting'
      ? colors.textMuted
      : connected
        ? colors.primary
        : colors.textMuted;

  return (
    <View style={styles.banner}>
      <View style={styles.lines}>
        <View style={styles.line}>
          <View style={[styles.dot, { backgroundColor: connectionDot }]} />
          <Text style={styles.lineText}>
            Connexion · {connectionLabelFr(relayState)}
          </Text>
        </View>
        <View style={styles.line}>
          <View
            style={[
              styles.dot,
              { backgroundColor: e2eeActive ? colors.primary : colors.textMuted },
            ]}
          />
          <Text style={styles.lineTextMuted}>
            Chiffrement · {encryptionLabelFr(e2eeActive)}
          </Text>
        </View>
      </View>
      {dismissible && onDismiss ? (
        <Pressable onPress={onDismiss} hitSlop={10} accessibilityLabel="Masquer">
          <X size={18} strokeWidth={2} color={colors.textMuted} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    marginHorizontal: space.lg,
    marginBottom: space.md,
    backgroundColor: colors.bgModal,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  lines: {
    flex: 1,
    gap: 4,
  },
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  lineText: {
    color: colors.text,
    fontSize: typography.caption,
    fontFamily: typography.fontFamilySemi,
  },
  lineTextMuted: {
    color: colors.textMuted,
    fontSize: typography.micro,
    fontFamily: typography.fontFamily,
  },
});
