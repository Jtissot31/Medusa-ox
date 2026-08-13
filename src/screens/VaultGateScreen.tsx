import { useCallback, useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import {
  OxButton,
  OxCard,
  OxScreen,
  OxStatusDot,
  OxText,
} from '../components/ui';
import {
  initMemoryConversationRepository,
  initSqlConversationRepository,
  type VaultBackend,
} from '../conversations';
import {
  hasStoredIdentity,
  hydrateIdentitySession,
  installEphemeralIdentitySession,
  lockIdentitySession,
  loadIdentity,
  readNetworkFingerprint,
  wipeIdentitySecrets,
} from '../crypto';
import { initIap } from '../iap';
import { clearSessionLock, lockSession } from '../keyboard';
import {
  initMemoryMessageRepository,
  initSqlMessageRepository,
  startEphemeralJanitor,
  stopEphemeralJanitor,
} from '../messages';
import { warmBlocklist } from '../moderation';
import { clearActiveCircuit, getRelayClient } from '../network';
import { VisualProtectionOverlay } from '../components/chat';
import { useVisualProtection } from '../hooks/useVisualProtection';
import { AppSwitcherMask, useScreenSecurity } from '../security';
import {
  openVaultDatabase,
  seedDecoyContentIfNeeded,
} from '../services/database/dbManager';
import { isVaultPinConfigured } from '../services/security/securityVault';
import {
  authenticateUnlock,
  describeBiometrics,
  getBiometricCapability,
  isSessionUnlocked,
  markSessionUnlocked,
  openEncryptedDb,
  subscribeVaultSession,
  type BiometricCapability,
  type EncryptedDb,
} from '../storage';
import {
  clearMediaVaultPreviewCache,
  initMemoryMediaVault,
  initSqlMediaVault,
} from '../vault';
import { colors, radius, space } from '../constants/theme';

import { IdentitySetupPanel } from './IdentitySetupPanel';
import { LockScreen, type LockScreenUnlock } from './LockScreen';
import { VaultOpenPanel } from './VaultOpenPanel';

type VaultStatus = 'locked' | 'unlocking' | 'open' | 'failed';

export function VaultGateScreen() {
  const screen = useScreenSecurity();
  const visual = useVisualProtection();
  const [biometrics, setBiometrics] = useState<BiometricCapability | null>(null);
  const [vault, setVault] = useState<VaultStatus>('locked');
  const [dbStatus, setDbStatus] = useState<EncryptedDb | null>(null);
  const [vaultBackend, setVaultBackend] = useState<VaultBackend>('memory');
  const [error, setError] = useState<string | null>(null);
  const [fingerprint, setFingerprint] = useState<string | null>(null);
  const [needsIdentity, setNeedsIdentity] = useState(false);
  const [pinGate, setPinGate] = useState<boolean | null>(null);
  const [pinGateEpoch, setPinGateEpoch] = useState(0);

  useEffect(() => {
    void getBiometricCapability().then(setBiometrics);
    void initIap();
  }, []);

  useEffect(() => {
    void isVaultPinConfigured().then(setPinGate);
  }, [pinGateEpoch]);

  const onSessionLocked = useCallback(() => {
    lockSession('cadence');
    lockIdentitySession();
    stopEphemeralJanitor();
    clearMediaVaultPreviewCache();
    getRelayClient().disconnect();
    clearActiveCircuit();
    setFingerprint(null);
    setNeedsIdentity(false);
    setDbStatus(null);
    setVault('locked');
    setError('Session verrouillée (cadence / injection). Déverrouillez à nouveau.');
    setPinGateEpoch((n) => n + 1);
  }, []);

  // Background timeout / explicit vault lock → return to locked gate (no spam alerts).
  useEffect(() => {
    return subscribeVaultSession(() => {
      if (!isSessionUnlocked() && vault === 'open') {
        stopEphemeralJanitor();
        clearMediaVaultPreviewCache();
        getRelayClient().disconnect();
        clearActiveCircuit();
        setFingerprint(null);
        setNeedsIdentity(false);
        setDbStatus(null);
        setVault('locked');
        setError(null);
        setPinGateEpoch((n) => n + 1);
      }
    });
  }, [vault]);

  const openReposAfterAuth = useCallback(
    async (opts: {
      profile: 'main' | 'decoy';
      wrapKeyHex?: string;
      identitySeedHex?: string;
    }) => {
      clearSessionLock();

      let db: EncryptedDb;
      if (opts.profile === 'decoy' && opts.wrapKeyHex) {
        db = await openVaultDatabase('decoy', opts.wrapKeyHex);
      } else if (opts.wrapKeyHex) {
        db = await openVaultDatabase('main', opts.wrapKeyHex);
      } else {
        db = await openEncryptedDb();
      }

      setDbStatus(db);
      if (!db.ok && db.reason !== 'expo-go' && db.reason !== 'web') {
        setVault('failed');
        setError(db.message);
        return;
      }

      if (db.ok) {
        await initSqlConversationRepository(db.db);
        await initSqlMessageRepository(db.db);
        await initSqlMediaVault(db.db);
        setVaultBackend('sqlcipher');
      } else {
        initMemoryConversationRepository();
        initMemoryMessageRepository();
        initMemoryMediaVault();
        setVaultBackend('memory');
      }
      startEphemeralJanitor();
      await warmBlocklist();

      if (opts.profile === 'decoy') {
        if (opts.identitySeedHex) {
          installEphemeralIdentitySession(opts.identitySeedHex);
        } else {
          markSessionUnlocked();
        }
        try {
          const identity = await loadIdentity();
          if (!identity) {
            setVault('failed');
            setError('Profil indisponible.');
            return;
          }
          const fp = identity.fingerprint;
          wipeIdentitySecrets(identity);
          if (db.ok) {
            await seedDecoyContentIfNeeded(db.db, fp);
          }
          setFingerprint(fp);
          setNeedsIdentity(false);
          setVault('open');
        } catch (e) {
          setVault('failed');
          setError(e instanceof Error ? e.message : String(e));
        }
        return;
      }

      const identityExists = await hasStoredIdentity();
      if (identityExists) {
        try {
          const hydrated = await hydrateIdentitySession();
          if (!hydrated) {
            const fp = await readNetworkFingerprint();
            if (fp) {
              setVault('failed');
              setError(
                'Impossible de charger la clé d’identité. Réessayez de déverrouiller.',
              );
              return;
            }
            setFingerprint(null);
            setNeedsIdentity(true);
          } else {
            setFingerprint(hydrated.fingerprint);
            setNeedsIdentity(false);
          }
        } catch (e) {
          setVault('failed');
          setError(e instanceof Error ? e.message : String(e));
          return;
        }
      } else {
        setFingerprint(null);
        setNeedsIdentity(true);
      }

      setVault('open');
    },
    [],
  );

  const unlockBiometric = useCallback(async () => {
    setError(null);
    setVault('unlocking');
    clearSessionLock();

    const auth = await authenticateUnlock('Déverrouiller le coffre MEDUSA OX');
    if (!auth.ok) {
      setVault('locked');
      setError(auth.error);
      return;
    }

    await openReposAfterAuth({ profile: 'main' });
  }, [openReposAfterAuth]);

  const onPinUnlocked = useCallback(
    async (result: LockScreenUnlock) => {
      if (result.mode === 'purged') {
        setFingerprint(null);
        setNeedsIdentity(false);
        setDbStatus(null);
        setVault('locked');
        setError(null);
        setPinGate(false);
        setPinGateEpoch((n) => n + 1);
        return;
      }

      setError(null);
      setVault('unlocking');
      markSessionUnlocked();
      await openReposAfterAuth({
        profile: result.mode === 'decoy' ? 'decoy' : 'main',
        wrapKeyHex: result.wrapKeyHex,
        identitySeedHex: result.identitySeedHex,
      });
    },
    [openReposAfterAuth],
  );

  const onIdentityReady = useCallback((fp: string) => {
    setFingerprint(fp);
    setNeedsIdentity(false);
  }, []);

  // Open hub takes over the shell (no nested ScrollViews).
  if (vault === 'open' && fingerprint && !needsIdentity) {
    return (
      <View style={styles.root}>
        <VaultOpenPanel
          fingerprint={fingerprint}
          vaultBackend={vaultBackend}
          screenNativeReady={screen.nativeReady}
          onSessionLocked={onSessionLocked}
        />
        <AppSwitcherMask visible={screen.appSwitcherMasked} />
        <VisualProtectionOverlay
          visible={visual.globalMasked && visual.reason !== 'background'}
          reason={visual.reason}
          blurOpacity={visual.blurOpacity}
        />
      </View>
    );
  }

  // PIN gate (primary / decoy / duress) — no mode hints on UI.
  if (vault === 'locked' && pinGate === true) {
    return (
      <View style={styles.root}>
        <LockScreen onUnlocked={(r) => void onPinUnlocked(r)} />
        <AppSwitcherMask visible={screen.appSwitcherMasked} />
        <VisualProtectionOverlay
          visible={visual.globalMasked && visual.reason !== 'background'}
          reason={visual.reason}
          blurOpacity={visual.blurOpacity}
        />
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <OxScreen contentStyle={styles.content}>
        <View style={styles.hero}>
          <OxText variant="mono" style={styles.brand}>
            MEDUSA OX
          </OxText>
          <OxText variant="hero" style={styles.tagline}>
            Anonyme. Chiffré.
          </OxText>
          <OxText variant="caption" style={styles.sub}>
            Aucun téléphone. Aucun SMS. 100 % data.
          </OxText>
        </View>

        <OxCard style={styles.card}>
          <OxStatusDot
            ok={screen.nativeReady}
            label="Protection d’écran"
            detail={
              screen.nativeReady
                ? 'FLAG_SECURE / capture iOS / App Switcher'
                : 'Module natif indisponible'
            }
          />
          <OxStatusDot
            ok={Boolean(biometrics?.hardware)}
            label="Verrou biométrique"
            detail={biometrics ? describeBiometrics(biometrics) : '…'}
          />
          <OxStatusDot
            ok={vault === 'open'}
            label="SQLCipher"
            detail={dbDetail(vault, dbStatus)}
            warn={
              vault === 'open' &&
              dbStatus != null &&
              !dbStatus.ok &&
              (dbStatus.reason === 'expo-go' || dbStatus.reason === 'web')
            }
          />
          <OxStatusDot
            ok={Boolean(fingerprint)}
            label="Identité ZK"
            detail={
              fingerprint
                ? 'Ed25519 / X25519 enregistrée'
                : needsIdentity && vault === 'open'
                  ? 'À créer (phrase BIP-39)'
                  : 'Verrouillée'
            }
          />
          <OxStatusDot
            ok={vault === 'open' && Boolean(fingerprint)}
            label="Réseau oignon"
            detail={
              vault === 'open' && fingerprint
                ? 'WebSocket · 3 hops · zéro telecom'
                : 'Verrouillé'
            }
          />
        </OxCard>

        {screen.screenshotPulse ? (
          <View style={styles.danger}>
            <OxText variant="label" danger>
              Capture d’écran détectée
            </OxText>
          </View>
        ) : null}

        {error ? (
          <OxText variant="caption" danger>
            {error}
          </OxText>
        ) : null}

        {vault !== 'open' ? (
          <OxButton
            label={Platform.OS === 'web' ? 'Continuer' : 'Déverrouiller'}
            onPress={() => void unlockBiometric()}
            loading={vault === 'unlocking' || pinGate === null}
            variant="cyber"
          />
        ) : needsIdentity ? (
          <IdentitySetupPanel onReady={onIdentityReady} />
        ) : null}
      </OxScreen>

      <AppSwitcherMask visible={screen.appSwitcherMasked} />
      <VisualProtectionOverlay
        visible={visual.globalMasked && visual.reason !== 'background'}
        reason={visual.reason}
        blurOpacity={visual.blurOpacity}
      />
    </View>
  );
}

function dbDetail(vault: VaultStatus, dbStatus: EncryptedDb | null): string {
  if (vault === 'locked') {
    return 'Verrouillé — clé dans SecureStore';
  }
  if (vault === 'unlocking') {
    return 'Ouverture…';
  }
  if (!dbStatus) {
    return 'Inconnu';
  }
  if (dbStatus.ok) {
    return `Ouvert (schéma v${dbStatus.schemaVersion})`;
  }
  if (dbStatus.reason === 'expo-go') {
    return vault === 'open'
      ? 'Expo Go — non chiffré (prebuild requis)'
      : 'Besoin d’un build natif (prebuild)';
  }
  if (dbStatus.reason === 'web') {
    return vault === 'open'
      ? 'Web — stockage mémoire (aperçu dev)'
      : 'SQLCipher indisponible sur le web';
  }
  return dbStatus.message;
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bgPrimary,
  },
  content: {
    paddingTop: 72,
    gap: space.xl,
  },
  hero: {
    gap: space.sm,
    marginBottom: space.sm,
  },
  brand: {
    letterSpacing: 4,
    fontSize: 13,
  },
  tagline: {},
  sub: {},
  card: {
    gap: space.lg,
  },
  danger: {
    backgroundColor: colors.statusDangerDim,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.statusDanger,
    padding: space.md,
    alignItems: 'center',
  },
});
