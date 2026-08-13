/**
 * Mon QR — identity OT display + prefs. Scanner is secondary (FAB → ScanInviteScreen).
 */
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { QrCodeView } from '../components/QrCodeView';
import { ChevronLeft, ScanLine } from '../components/icons/lucide';
import { TgFab } from '../components/shell';
import { OxText } from '../components/ui';
import { shortFingerprint } from '../crypto';
import type { IdentityKeypair } from '../crypto/keygen';
import { publicKeysHex } from '../crypto/keygen';
import {
  buildSignedIdentityUrl,
  DEFAULT_IDENTITY_QR_PREFS,
  getIdentityQrPrefs,
  setIdentityQrPrefs,
  subscribeIdentityOt,
  subscribeIdentityQrPrefs,
  type IdentityQrPrefs,
} from '../invites/identityOt';
import { colors, radius, space, typography } from '../constants/theme';

type MyIdentityQrScreenProps = {
  identity: IdentityKeypair;
  onBack: () => void;
  onScan: () => void;
};

export function MyIdentityQrScreen({
  identity,
  onBack,
  onScan,
}: MyIdentityQrScreenProps) {
  const insets = useSafeAreaInsets();
  const keys = publicKeysHex(identity);
  const [url, setUrl] = useState<string | null>(null);
  const [qrPrefs, setQrPrefs] = useState<IdentityQrPrefs>(DEFAULT_IDENTITY_QR_PREFS);
  const [error, setError] = useState<string | null>(null);
  const [prefsError, setPrefsError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      try {
        const [next, prefs] = await Promise.all([
          buildSignedIdentityUrl(identity),
          getIdentityQrPrefs(),
        ]);
        if (!cancelled) {
          setUrl(next);
          setQrPrefs(prefs);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : 'Impossible de préparer le QR d’identité.',
          );
        }
      }
    };
    void refresh();
    const unsubOt = subscribeIdentityOt((minted) => {
      if (!cancelled) {
        setUrl(minted.url);
      }
    });
    const unsubPrefs = subscribeIdentityQrPrefs((prefs) => {
      if (!cancelled) {
        setQrPrefs(prefs);
      }
    });
    return () => {
      cancelled = true;
      unsubOt();
      unsubPrefs();
    };
  }, [identity]);

  const patchQrPrefs = useCallback(async (patch: Partial<IdentityQrPrefs>) => {
    try {
      const next = await setIdentityQrPrefs(patch);
      setQrPrefs(next);
      setPrefsError(null);
    } catch (err) {
      setPrefsError(
        err instanceof Error
          ? err.message
          : 'Impossible d’enregistrer les options du QR.',
      );
    }
  }, []);

  const bottomPad = insets.bottom + space.xl + 72;

  return (
    <View style={styles.root}>
      <View style={[styles.topBar, { paddingTop: insets.top + space.sm }]}>
        <Pressable
          onPress={onBack}
          hitSlop={12}
          style={({ pressed }) => [styles.backChip, pressed && styles.pressed]}
          accessibilityLabel="Retour"
        >
          <ChevronLeft size={20} strokeWidth={2} color={colors.primary} />
          <OxText variant="label" cyber>
            Retour
          </OxText>
        </Pressable>
        <Text style={styles.title}>Mon QR</Text>
        <View style={styles.backSpacer} />
      </View>

      <ScrollView
        style={styles.flex}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: bottomPad }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.fingerprint}>{shortFingerprint(keys.fingerprint)}</Text>

        {error ? <Text style={styles.errorText}>{error}</Text> : null}
        {prefsError ? <Text style={styles.errorText}>{prefsError}</Text> : null}

        {url ? (
          <View style={styles.qrSection}>
            <View style={styles.qrFrame}>
              <View
                style={qrPrefs.qrDisabled ? styles.qrDimmed : null}
                pointerEvents="none"
              >
                <QrCodeView value={url} size={220} />
              </View>
              {qrPrefs.qrDisabled ? (
                <View style={styles.qrDisabledOverlay}>
                  <Text style={styles.qrDisabledTitle}>
                    Demandes désactivées
                  </Text>
                </View>
              ) : null}
            </View>

            <View style={styles.options}>
              {!qrPrefs.qrDisabled ? (
                <Text style={styles.caption}>
                  {qrPrefs.qrPersistent ? 'QR permanent' : 'Usage unique'}
                </Text>
              ) : null}
              <View style={styles.optionsGroup}>
                <View style={styles.optionRow}>
                  <Text style={styles.optionLabel}>Demandes</Text>
                  <Switch
                    value={!qrPrefs.qrDisabled}
                    onValueChange={(value) => {
                      void patchQrPrefs({ qrDisabled: !value });
                    }}
                    trackColor={{
                      false: colors.toggleTrackOff,
                      true: colors.primary,
                    }}
                    thumbColor={colors.toggleThumb}
                    ios_backgroundColor={colors.toggleTrackOff}
                  />
                </View>
                <View style={styles.optionSeparator} />
                <View
                  style={[
                    styles.optionRow,
                    qrPrefs.qrDisabled ? styles.optionRowDisabled : null,
                  ]}
                >
                  <Text style={styles.optionLabel}>Garder le même QR</Text>
                  <Switch
                    value={qrPrefs.qrPersistent}
                    onValueChange={(value) => {
                      void patchQrPrefs({ qrPersistent: value });
                    }}
                    disabled={qrPrefs.qrDisabled}
                    trackColor={{
                      false: colors.toggleTrackOff,
                      true: colors.primary,
                    }}
                    thumbColor={colors.toggleThumb}
                    ios_backgroundColor={colors.toggleTrackOff}
                  />
                </View>
              </View>
            </View>
          </View>
        ) : !error ? (
          <View style={styles.loading}>
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : null}
      </ScrollView>

      <TgFab
        Icon={ScanLine}
        label="Scanner qr code"
        accessibilityLabel="Scanner qr code"
        bottomOffset={space.xl}
        onPress={onScan}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bgPrimary,
  },
  flex: {
    flex: 1,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.lg,
    paddingBottom: space.md,
  },
  backChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    minWidth: 72,
  },
  backSpacer: {
    minWidth: 72,
  },
  title: {
    color: colors.text,
    fontSize: typography.size.lg,
    fontFamily: typography.fontFamilyHeavy,
    letterSpacing: -0.3,
  },
  scrollContent: {
    paddingHorizontal: space.lg,
    gap: space.md,
    alignItems: 'center',
  },
  fingerprint: {
    color: colors.textMuted,
    fontSize: typography.meta,
    fontFamily: typography.fontFamilyMedium,
    textAlign: 'center',
  },
  qrSection: {
    width: '100%',
    alignItems: 'center',
    gap: space.md,
  },
  qrFrame: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  qrDimmed: {
    opacity: 0.12,
  },
  qrDisabledOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.lg,
  },
  qrDisabledTitle: {
    color: colors.textMuted,
    fontSize: typography.body,
    fontFamily: typography.fontFamilyMedium,
    textAlign: 'center',
  },
  options: {
    width: '100%',
    gap: space.sm,
  },
  caption: {
    color: colors.textMuted,
    fontSize: typography.micro,
    fontFamily: typography.fontFamilyMedium,
    textAlign: 'center',
    letterSpacing: 0.2,
  },
  optionsGroup: {
    width: '100%',
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderSubtle,
    overflow: 'hidden',
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
    minHeight: 44,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  optionRowDisabled: {
    opacity: 0.4,
  },
  optionSeparator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.borderSubtle,
    marginLeft: space.md,
  },
  optionLabel: {
    flex: 1,
    minWidth: 0,
    color: colors.text,
    fontSize: typography.caption,
    fontFamily: typography.fontFamilyMedium,
  },
  loading: {
    paddingVertical: space.xl,
  },
  errorText: {
    color: colors.danger,
    fontSize: typography.meta,
    fontFamily: typography.fontFamily,
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.7,
  },
});
