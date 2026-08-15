/**
 * OX- alias settings — copy, QR, Ghost Mode, regenerate, delete.
 */
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Switch,
  View,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { QrCodeView } from './QrCodeView';
import { Copy, EyeOff, QrCode } from './icons/lucide';
import {
  OxButton,
  OxCard,
  OxModal,
  OxText,
} from './ui';
import type { IdentityKeypair } from '../crypto/keygen';
import { colors, radius, space, typography } from '../constants/theme';
import {
  buildAliasQrValue,
  getAliasServerSalt,
} from '../services/api/AliasService';
import {
  deleteAlias,
  ensureAliasRegistered,
  getAliasProfile,
  regenerateAliasWithIdentity,
  setAliasGhostMode,
  subscribeAlias,
  type AliasProfile,
} from '../services/contactService';

export type AliasSettingsCardProps = {
  identity: IdentityKeypair;
  onAliasChange?: () => void;
};

export function AliasSettingsCard({
  identity,
  onAliasChange,
}: AliasSettingsCardProps) {
  const [profile, setProfile] = useState<AliasProfile | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [regenOpen, setRegenOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [qrValue, setQrValue] = useState<string | null>(null);

  const pulse = useSharedValue(1);
  const cardAnim = useAnimatedStyle(() => ({
    transform: [{ scale: pulse.value }],
  }));

  const flashSuccess = useCallback(() => {
    pulse.value = withSequence(
      withTiming(0.98, { duration: 80 }),
      withSpring(1, { damping: 12, stiffness: 220 }),
    );
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  }, [pulse]);

  useEffect(() => {
    void getAliasProfile().then(setProfile);
    return subscribeAlias(setProfile);
  }, []);

  const isActive = profile?.status !== 'PAUSED';
  const alias = profile?.alias ?? '—';

  const onCopy = async () => {
    if (!profile?.alias) {
      return;
    }
    await Clipboard.setStringAsync(profile.alias);
    setStatusMsg('Alias copié');
    flashSuccess();
    setTimeout(() => setStatusMsg(null), 2000);
  };

  const onShowQr = async () => {
    if (!profile?.alias) {
      return;
    }
    try {
      const salt = await getAliasServerSalt();
      setQrValue(buildAliasQrValue(profile.alias, salt));
      setQrOpen(true);
    } catch (err) {
      setStatusMsg(
        err instanceof Error ? err.message : 'QR indisponible.',
      );
    }
  };

  const onToggleGhost = async (next: boolean) => {
    if (busy || !profile) {
      return;
    }
    setBusy(true);
    setStatusMsg(null);
    try {
      const nextProfile = await setAliasGhostMode(identity, next);
      setProfile(nextProfile);
      setStatusMsg(next ? 'Alias actif' : 'Mode fantôme — demandes suspendues');
      flashSuccess();
      onAliasChange?.();
    } catch (err) {
      setStatusMsg(
        err instanceof Error ? err.message : 'Impossible de changer le statut.',
      );
    } finally {
      setBusy(false);
    }
  };

  const onRegenerate = async () => {
    if (busy || !profile) {
      return;
    }
    setBusy(true);
    try {
      const next = await regenerateAliasWithIdentity(identity, profile.alias);
      setProfile({
        alias: next.alias,
        status: next.status,
        updatedAt: next.updatedAt,
      });
      setRegenOpen(false);
      setStatusMsg(`Nouvel alias · ${next.alias}`);
      flashSuccess();
      onAliasChange?.();
    } catch (err) {
      setStatusMsg(
        err instanceof Error ? err.message : 'Régénération impossible.',
      );
    } finally {
      setBusy(false);
    }
  };

  const onDelete = async () => {
    if (busy || !profile) {
      return;
    }
    setBusy(true);
    try {
      await deleteAlias(identity, profile.alias);
      await ensureAliasRegistered(identity);
      const fresh = await getAliasProfile();
      setProfile(fresh);
      setDeleteOpen(false);
      setStatusMsg('Alias supprimé — un nouveau sera créé à la prochaine ouverture');
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      onAliasChange?.();
    } catch (err) {
      setStatusMsg(
        err instanceof Error ? err.message : 'Suppression impossible.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Animated.View style={cardAnim}>
        <OxCard style={styles.card}>
          <View style={styles.headerRow}>
            <View style={styles.titleBlock}>
              <OxText variant="label" muted>
                Alias OX-
              </OxText>
              <OxText variant="title" style={styles.aliasText}>
                {alias}
              </OxText>
            </View>
            {!isActive ? (
              <View style={styles.ghostBadge}>
                <EyeOff size={14} strokeWidth={2} color={colors.warning} />
                <OxText variant="caption" style={styles.ghostLabel}>
                  Fantôme
                </OxText>
              </View>
            ) : null}
          </View>

          <View style={styles.actionRow}>
            <Pressable
              onPress={() => void onCopy()}
              disabled={!profile?.alias}
              style={({ pressed }) => [
                styles.iconBtn,
                pressed && styles.pressed,
              ]}
              accessibilityLabel="Copier l’alias"
            >
              <Copy size={18} strokeWidth={2} color={colors.primary} />
              <OxText variant="caption" cyber>
                Copier
              </OxText>
            </Pressable>
            <Pressable
              onPress={() => void onShowQr()}
              disabled={!profile?.alias}
              style={({ pressed }) => [
                styles.iconBtn,
                pressed && styles.pressed,
              ]}
              accessibilityLabel="QR code alias"
            >
              <QrCode size={18} strokeWidth={2} color={colors.primary} />
              <OxText variant="caption" cyber>
                QR Code
              </OxText>
            </Pressable>
          </View>

          <View style={styles.toggleRow}>
            <View style={styles.toggleText}>
              <OxText variant="label">Mode fantôme</OxText>
              <OxText variant="caption" muted>
                Pause les demandes entrantes sans supprimer l’alias
              </OxText>
            </View>
            <Switch
              value={isActive}
              onValueChange={(v) => void onToggleGhost(v)}
              disabled={busy || !profile}
              trackColor={{
                false: colors.border,
                true: colors.primaryMuted,
              }}
              thumbColor={isActive ? colors.primary : colors.textMuted}
            />
          </View>

          <View style={styles.btnStack}>
            <OxButton
              label="Régénérer un nouvel Alias OX-"
              onPress={() => setRegenOpen(true)}
              variant="secondary"
              disabled={busy}
              loading={busy && regenOpen}
            />
            <OxButton
              label="Supprimer l’Alias"
              onPress={() => setDeleteOpen(true)}
              variant="danger"
              disabled={busy}
            />
          </View>

          {statusMsg ? (
            <OxText variant="caption" style={styles.statusLine}>
              {statusMsg}
            </OxText>
          ) : null}
        </OxCard>
      </Animated.View>

      <OxModal
        visible={regenOpen}
        title="Régénérer l’alias ?"
        message="L’ancien alias OX- ne recevra plus de demandes. Les conversations acceptées restent actives."
        onClose={() => setRegenOpen(false)}
        primaryLabel="Régénérer"
        primaryVariant="cyber"
        primaryLoading={busy}
        onPrimary={() => void onRegenerate()}
      />

      <OxModal
        visible={deleteOpen}
        title="Supprimer l’alias ?"
        message="L’index aveugle sera retiré du relais. Vous pourrez en créer un nouveau plus tard."
        onClose={() => setDeleteOpen(false)}
        primaryLabel="Supprimer"
        primaryVariant="danger"
        primaryLoading={busy}
        onPrimary={() => void onDelete()}
      />

      <OxModal
        visible={qrOpen}
        title="QR Alias OX-"
        message="Partagez cet alias pour recevoir des demandes de contact."
        onClose={() => setQrOpen(false)}
      >
        {qrValue ? (
          <View style={styles.qrWrap}>
            <QrCodeView value={qrValue} size={200} label={alias} />
          </View>
        ) : null}
      </OxModal>
    </>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: space.lg,
    borderColor: colors.border,
    backgroundColor: colors.bgSurface,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: space.md,
  },
  titleBlock: {
    flex: 1,
    gap: space.xs,
  },
  aliasText: {
    letterSpacing: 1.2,
    fontFamily: typography.fontFamilySemi,
    color: colors.primary,
  },
  ghostBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: space.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.warningMuted,
    borderWidth: 1,
    borderColor: colors.warning + '55',
  },
  ghostLabel: {
    color: colors.warning,
  },
  actionRow: {
    flexDirection: 'row',
    gap: space.md,
  },
  iconBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    paddingVertical: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgPrimary,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingTop: space.xs,
  },
  toggleText: {
    flex: 1,
    gap: 2,
  },
  btnStack: {
    gap: space.sm,
  },
  statusLine: {
    color: colors.primary,
    textAlign: 'center',
  },
  qrWrap: {
    alignItems: 'center',
    paddingVertical: space.md,
  },
  pressed: {
    opacity: 0.75,
  },
});
