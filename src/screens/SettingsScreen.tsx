import Constants from 'expo-constants';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';

import { ChevronDown, ChevronLeft, ChevronRight } from '../components/icons/lucide';
import {
  OxButton,
  OxCard,
  OxChip,
  OxScreen,
  OxText,
} from '../components/ui';
import { colors, space, typography } from '../constants/theme';
import { useAndroidBackHandler } from '../hooks/useAndroidBackHandler';
import {
  disableMockPlus,
  enableMockPlus,
  getEntitlement,
  getIapCatalog,
  initIap,
  isExpoGo,
  purchaseSubscription,
  restoreSubscriptions,
  subscribeEntitlement,
  type EntitlementSnapshot,
  type IapCatalogItem,
} from '../iap';
import {
  listBlockedPeers,
  subscribeBlocklist,
  unblockPeer,
  type BlockedPeer,
} from '../moderation';
import {
  loadSettingsPreferences,
  settingsCopy,
  subscribeSettingsPreferences,
  updateSettingsPreferences,
  type AppLocale,
  type SettingsPreferences,
} from '../settings';
import {
  getBiometricCapability,
  type BiometricCapability,
} from '../storage';

import { SecuritySettingsScreen } from './SecuritySettingsScreen';

type SettingsScreenProps = {
  onLock: () => void;
  /** When set (gear / stack), shows a back control in the header. */
  onBack?: () => void;
  /** Extra scroll padding so content clears the floating tab bar. */
  contentBottomPad?: number;
};

function appVersion(): string {
  return (
    Constants.expoConfig?.version ??
    Constants.nativeAppVersion ??
    '0.1.0'
  );
}

export function SettingsScreen({
  onLock,
  onBack,
  contentBottomPad,
}: SettingsScreenProps) {
  const [prefs, setPrefs] = useState<SettingsPreferences>({
    locale: 'fr',
    notificationsEnabled: true,
    biometricLockPreferred: false,
  });
  const [biometrics, setBiometrics] = useState<BiometricCapability | null>(null);
  const [blocked, setBlocked] = useState<BlockedPeer[]>([]);
  const [blockedOpen, setBlockedOpen] = useState(false);
  const [securityOpen, setSecurityOpen] = useState(false);
  const [advancedSecurity, setAdvancedSecurity] = useState(false);
  const [entitlement, setEntitlement] = useState<EntitlementSnapshot>(getEntitlement());
  const [catalog, setCatalog] = useState<IapCatalogItem[]>(getIapCatalog());
  const [status, setStatus] = useState<string | null>(null);
  const [busySku, setBusySku] = useState<string | null>(null);

  const t = useMemo(() => settingsCopy(prefs.locale), [prefs.locale]);
  const bioAvailable = Boolean(biometrics?.hardware && biometrics?.enrolled);
  const version = useMemo(() => appVersion(), []);

  useAndroidBackHandler(() => {
    setAdvancedSecurity(false);
    return true;
  }, advancedSecurity);

  const reloadBlocked = useCallback(async () => {
    setBlocked(await listBlockedPeers());
  }, []);

  useEffect(() => {
    void loadSettingsPreferences().then(setPrefs);
    const unsubPrefs = subscribeSettingsPreferences(setPrefs);
    void getBiometricCapability().then(setBiometrics);
    void reloadBlocked();
    const unsubBlock = subscribeBlocklist(() => {
      void reloadBlocked();
    });
    const unsubEnt = subscribeEntitlement(setEntitlement);
    void initIap().then(() => {
      setCatalog(getIapCatalog());
    });
    return () => {
      unsubPrefs();
      unsubBlock();
      unsubEnt();
    };
  }, [reloadBlocked]);

  const setLocale = (locale: AppLocale) => {
    void updateSettingsPreferences({ locale });
  };

  const onPurchase = async (sku: IapCatalogItem['id']) => {
    setBusySku(sku);
    setStatus(null);
    const res = await purchaseSubscription(sku);
    setStatus(res.messageFr);
    setBusySku(null);
  };

  const onBiometricToggle = (value: boolean) => {
    if (!bioAvailable) {
      return;
    }
    void updateSettingsPreferences({ biometricLockPreferred: value });
  };

  if (advancedSecurity) {
    return (
      <SecuritySettingsScreen onBack={() => setAdvancedSecurity(false)} />
    );
  }

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        {onBack ? (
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
        ) : null}
        <Text style={[styles.brand, onBack && styles.brandCentered]}>{t.title}</Text>
        {onBack ? <View style={styles.backSpacer} /> : null}
      </View>

      <OxScreen
        contentStyle={
          contentBottomPad != null
            ? { paddingTop: space.xs, gap: space.md, paddingBottom: contentBottomPad }
            : styles.scrollContent
        }
      >
        {/* Langue */}
        <OxCard style={styles.section}>
          <OxText variant="label">{t.language}</OxText>
          <View style={styles.chipRow}>
            <OxChip
              label={t.languageFr}
              selected={prefs.locale === 'fr'}
              onPress={() => setLocale('fr')}
            />
            <OxChip
              label={t.languageEn}
              selected={prefs.locale === 'en'}
              onPress={() => setLocale('en')}
            />
          </View>
        </OxCard>

        {/* Apparence */}
        <OxCard style={styles.section}>
          <OxText variant="label">{t.appearance}</OxText>
          <SettingsToggleRow
            title={t.darkTheme}
            meta={t.darkThemeLocked}
            value
            disabled
            onValueChange={() => undefined}
          />
        </OxCard>

        {/* Notifications */}
        <OxCard style={styles.section}>
          <OxText variant="label">{t.notifications}</OxText>
          <SettingsToggleRow
            title={t.notificationsHint}
            value={prefs.notificationsEnabled}
            onValueChange={(value) => {
              void updateSettingsPreferences({ notificationsEnabled: value });
            }}
          />
        </OxCard>

        {/* Confidentialité */}
        <OxCard padded={false} style={styles.section}>
          <View style={styles.sectionLabelPad}>
            <OxText variant="label">{t.privacy}</OxText>
          </View>
          <Pressable
            onPress={() => setBlockedOpen((v) => !v)}
            style={({ pressed }) => [styles.expandRow, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel={t.blocked}
          >
            <View style={styles.expandText}>
              <OxText variant="label">{t.blocked}</OxText>
              <OxText variant="caption">{t.blockedCount(blocked.length)}</OxText>
            </View>
            {blockedOpen ? (
              <ChevronDown size={20} strokeWidth={2} color={colors.textMuted} />
            ) : (
              <ChevronRight size={20} strokeWidth={2} color={colors.textMuted} />
            )}
          </Pressable>

          {blockedOpen ? (
            <View style={styles.expandBody}>
              {blocked.length === 0 ? (
                <OxText variant="caption" muted>
                  {t.blockedEmpty}
                </OxText>
              ) : (
                blocked.map((b) => (
                  <View key={b.fingerprint} style={styles.blockedItem}>
                    <View style={styles.expandText}>
                      <OxText variant="label" numberOfLines={1}>
                        {b.note?.trim() || t.blocked}
                      </OxText>
                      <OxText variant="caption" numberOfLines={1}>
                        {new Date(b.blockedAt).toLocaleString(
                          prefs.locale === 'en' ? 'en-CA' : 'fr-CA',
                        )}
                      </OxText>
                    </View>
                    <OxButton
                      label={t.unblock}
                      variant="ghost"
                      onPress={() => {
                        void unblockPeer(b.fingerprint).then(reloadBlocked);
                      }}
                    />
                  </View>
                ))
              )}
            </View>
          ) : null}
        </OxCard>

        {/* Abonnement */}
        <OxCard style={styles.section}>
          <OxText variant="label">{t.subscription}</OxText>
          <OxText variant="body">{t.plusTitle}</OxText>
          <OxText variant="caption">
            {t.plusStatus} · {entitlement.statusLabelFr}
          </OxText>

          {catalog.map((item) => (
            <OxButton
              key={item.id}
              label={`${item.title} · ${item.priceLabel}`}
              variant="secondary"
              loading={busySku === item.id}
              onPress={() => void onPurchase(item.id)}
              style={styles.gapTop}
            />
          ))}

          <OxButton
            label={t.restorePurchases}
            variant="ghost"
            onPress={() => {
              void restoreSubscriptions().then((r) => setStatus(r.messageFr));
            }}
            style={styles.gapTop}
          />

          {isExpoGo() || entitlement.mock || entitlement.tier === 'free' ? (
            <OxButton
              label={entitlement.mock ? t.mockDisable : t.mockEnable}
              variant={entitlement.mock ? 'ghost' : 'cyber'}
              onPress={() => {
                if (entitlement.mock) {
                  disableMockPlus();
                  setStatus(null);
                } else {
                  enableMockPlus();
                }
              }}
              style={styles.gapTop}
            />
          ) : null}

          {status ? (
            <OxText variant="caption" muted style={styles.gapTop}>
              {status}
            </OxText>
          ) : null}
        </OxCard>

        {/* Sécurité (replié) */}
        <OxCard padded={false} style={styles.section}>
          <Pressable
            onPress={() => setSecurityOpen((v) => !v)}
            style={({ pressed }) => [styles.expandRow, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel={t.security}
          >
            <OxText variant="label">{t.security}</OxText>
            {securityOpen ? (
              <ChevronDown size={20} strokeWidth={2} color={colors.textMuted} />
            ) : (
              <ChevronRight size={20} strokeWidth={2} color={colors.textMuted} />
            )}
          </Pressable>

          {securityOpen ? (
            <View style={styles.expandBody}>
              <SettingsToggleRow
                title={t.biometricLock}
                meta={
                  bioAvailable
                    ? 'Le coffre s’ouvre au PIN — biométrie non utilisée à l’ouverture'
                    : t.biometricUnavailable
                }
                value={bioAvailable && prefs.biometricLockPreferred}
                disabled={!bioAvailable}
                onValueChange={onBiometricToggle}
              />
              <OxButton
                label="Codes PIN / urgence"
                variant="secondary"
                onPress={() => setAdvancedSecurity(true)}
                style={styles.gapTop}
              />
              <OxButton
                label={t.lockVault}
                variant="danger"
                onPress={onLock}
                style={styles.gapTop}
              />
            </View>
          ) : null}
        </OxCard>

        {/* À propos */}
        <OxCard style={styles.section}>
          <View style={styles.aboutRow}>
            <OxText variant="label">{t.about}</OxText>
            <OxText variant="caption">
              {t.version} {version}
            </OxText>
          </View>
        </OxCard>
      </OxScreen>
    </View>
  );
}

type SettingsToggleRowProps = {
  title: string;
  meta?: string;
  value: boolean;
  disabled?: boolean;
  onValueChange: (value: boolean) => void;
};

function SettingsToggleRow({
  title,
  meta,
  value,
  disabled,
  onValueChange,
}: SettingsToggleRowProps) {
  return (
    <View style={styles.toggleRow}>
      <View style={styles.expandText}>
        <OxText variant="label">{title}</OxText>
        {meta ? (
          <OxText variant="caption" muted>
            {meta}
          </OxText>
        ) : null}
      </View>
      <Switch
        value={value}
        disabled={disabled}
        onValueChange={onValueChange}
        trackColor={{
          false: colors.toggleTrackOff,
          true: colors.toggleTrackOn,
        }}
        thumbColor={colors.toggleThumb}
        ios_backgroundColor={colors.toggleTrackOff}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bgPrimary,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.md,
    gap: space.sm,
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
  brand: {
    color: colors.text,
    fontSize: typography.size.xl,
    fontFamily: typography.fontFamilyHeavy,
    letterSpacing: -0.4,
  },
  brandCentered: {
    flex: 1,
    textAlign: 'center',
  },
  scrollContent: {
    paddingTop: space.xs,
    gap: space.md,
  },
  section: {
    gap: space.md,
  },
  sectionLabelPad: {
    paddingHorizontal: space.lg,
    paddingTop: space.lg,
    paddingBottom: space.xs,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  expandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    padding: space.lg,
  },
  expandText: {
    flex: 1,
    gap: space.xs,
  },
  expandBody: {
    paddingHorizontal: space.lg,
    paddingBottom: space.lg,
    gap: space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  blockedItem: {
    gap: space.sm,
    paddingVertical: space.xs,
  },
  aboutRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
  },
  gapTop: {
    marginTop: space.sm,
  },
  pressed: {
    opacity: 0.88,
    backgroundColor: colors.surfaceElevated,
  },
});
