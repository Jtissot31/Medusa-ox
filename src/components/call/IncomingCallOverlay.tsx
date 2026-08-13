import { useEffect, useState, type ReactNode } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Phone, PhoneOff, User } from '../icons/lucide';

import {
  acceptPendingIncomingCall,
  declinePendingIncomingCall,
  subscribePendingIncomingCall,
  type PendingIncomingCall,
} from '../../services/incomingCallStore';
import { colors, radius, space, typography } from '../../constants/theme';

const AVATAR_SIZE = 88;
const ACTION_SIZE = 64;

export function IncomingCallOverlay() {
  const [pending, setPending] = useState<PendingIncomingCall | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => subscribePendingIncomingCall(setPending), []);

  const visible = pending != null;

  const onAccept = () => {
    if (busy) {
      return;
    }
    setBusy(true);
    void acceptPendingIncomingCall().finally(() => setBusy(false));
  };

  const onDecline = () => {
    if (busy) {
      return;
    }
    setBusy(true);
    void declinePendingIncomingCall().finally(() => setBusy(false));
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={() => void onDecline()}
    >
      <View style={styles.backdrop}>
        <View style={styles.sheet} accessibilityViewIsModal>
          <View style={styles.avatar}>
            <User size={40} strokeWidth={1.75} color={colors.textSecondary} />
          </View>

          <Text style={styles.displayName} numberOfLines={2}>
            {pending?.displayName ?? 'Contact mystère'}
          </Text>
          <Text style={styles.subtitle}>Appel entrant…</Text>

          <View style={styles.actions}>
            <ActionButton
              label="Refuser"
              onPress={onDecline}
              disabled={busy}
              variant="decline"
              icon={<PhoneOff size={26} strokeWidth={2} color={colors.text} />}
              accessibilityLabel="Refuser l'appel"
            />
            <ActionButton
              label="Répondre"
              onPress={onAccept}
              disabled={busy}
              variant="accept"
              icon={<Phone size={26} strokeWidth={2} color={colors.background} />}
              accessibilityLabel="Répondre à l'appel"
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

type ActionButtonProps = {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  variant: 'accept' | 'decline';
  icon: ReactNode;
  accessibilityLabel: string;
};

function ActionButton({
  label,
  onPress,
  disabled,
  variant,
  icon,
  accessibilityLabel,
}: ActionButtonProps) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [
        styles.actionWrap,
        pressed && !disabled && styles.actionPressed,
        disabled && styles.actionDisabled,
      ]}
    >
      <View
        style={[
          styles.actionBtn,
          variant === 'accept' && styles.actionAccept,
          variant === 'decline' && styles.actionDecline,
        ]}
      >
        {icon}
      </View>
      <Text style={styles.actionLabel}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: colors.overlay,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.lg,
  },
  sheet: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: colors.bgModal,
    borderRadius: radius.sheet,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: space.xl,
    paddingTop: space.xxl,
    paddingBottom: space.xl,
    alignItems: 'center',
    gap: space.sm,
  },
  avatar: {
    width: AVATAR_SIZE,
    height: AVATAR_SIZE,
    borderRadius: AVATAR_SIZE / 2,
    backgroundColor: colors.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: space.md,
  },
  displayName: {
    color: colors.text,
    fontSize: typography.sectionTitle,
    fontFamily: typography.fontFamilySemi,
    letterSpacing: -0.3,
    textAlign: 'center',
  },
  subtitle: {
    color: colors.textSecondary,
    fontSize: typography.body,
    fontFamily: typography.fontFamilyMedium,
    marginTop: space.xs,
    marginBottom: space.lg,
    textAlign: 'center',
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'center',
    gap: space.xxl,
    marginTop: space.md,
  },
  actionWrap: {
    alignItems: 'center',
    gap: space.sm,
    minWidth: 80,
  },
  actionPressed: {
    opacity: 0.88,
  },
  actionDisabled: {
    opacity: 0.55,
  },
  actionBtn: {
    width: ACTION_SIZE,
    height: ACTION_SIZE,
    borderRadius: ACTION_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionAccept: {
    backgroundColor: colors.primary,
  },
  actionDecline: {
    backgroundColor: colors.dangerMuted,
    borderWidth: 1,
    borderColor: colors.danger,
  },
  actionLabel: {
    color: colors.textMuted,
    fontSize: typography.micro,
    fontFamily: typography.fontFamilyMedium,
    textAlign: 'center',
  },
});
