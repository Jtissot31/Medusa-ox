import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import {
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
import { ensureNetworkKillWatch } from '../security/networkKillSwitch';
import { loadDefensePreferences } from '../security/defensePreferences';
import {
  openVaultDatabase,
  seedDecoyContentIfNeeded,
} from '../services/database/dbManager';
import { reconcileVaultGate } from '../services/security/securityVault';
import {
  isSessionUnlocked,
  lockVaultSession,
  markSessionUnlocked,
  openEncryptedDb,
  subscribeVaultSession,
  type EncryptedDb,
} from '../storage';
import {
  clearMediaVaultPreviewCache,
  initMemoryMediaVault,
  initSqlMediaVault,
} from '../vault';
import { colors, radius, space } from '../constants/theme';
import {
  VAULT_CONFIG_READ_MESSAGE,
  VAULT_GATE_RECONCILE_TIMEOUT_MS,
  VAULT_OPEN_TIMEOUT_MESSAGE,
  VAULT_UNLOCK_OPEN_TIMEOUT_MS,
  withTimeout,
} from '../utils/withTimeout';

import { IdentitySetupPanel } from './IdentitySetupPanel';
import { LockScreen, type LockScreenUnlock } from './LockScreen';
import { PinSetupScreen, type PinSetupUnlock } from './PinSetupScreen';
import { VaultErrorBoundary } from './VaultErrorBoundary';
import { VaultOpenPanel } from './VaultOpenPanel';
import { WordGuardSetupScreen } from './WordGuardSetupScreen';

type VaultStatus = 'locked' | 'unlocking' | 'open';

export function VaultGateScreen() {
  const screen = useScreenSecurity();
  const visual = useVisualProtection();
  const [vault, setVault] = useState<VaultStatus>('locked');
  const [dbStatus, setDbStatus] = useState<EncryptedDb | null>(null);
  const [vaultBackend, setVaultBackend] = useState<VaultBackend>('memory');
  const [error, setError] = useState<string | null>(null);
  const [fingerprint, setFingerprint] = useState<string | null>(null);
  const [needsIdentity, setNeedsIdentity] = useState(false);
  const [pinGate, setPinGate] = useState<boolean | null>(null);
  const [wordGate, setWordGate] = useState<boolean | null>(null);
  const [pinGateEpoch, setPinGateEpoch] = useState(0);
  const pendingSetupUnlockRef = useRef<PinSetupUnlock | null>(null);
  /** Locks PinSetup → WordGuard so a late reconcile cannot clobber the transition. */
  const awaitingWordGuardRef = useRef(false);

  useEffect(() => {
    void initIap();
    void loadDefensePreferences();
    ensureNetworkKillWatch();
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const { pinConfigured, wordConfigured } = await withTimeout(
          reconcileVaultGate(),
          VAULT_GATE_RECONCILE_TIMEOUT_MS,
          VAULT_CONFIG_READ_MESSAGE,
        );
        if (cancelled) return;
        // Mid first-run: never overwrite WordGuard hand-off with stale reconcile.
        if (awaitingWordGuardRef.current) {
          setPinGate(true);
          setWordGate(false);
          return;
        }
        setError(null);
        setPinGate(pinConfigured);
        setWordGate(wordConfigured);
      } catch {
        // SecureStore hang / outer budget — never brick on LockScreen.
        // Fall through to PinSetup with reset affordance.
        if (cancelled) return;
        if (awaitingWordGuardRef.current) {
          setPinGate(true);
          setWordGate(false);
          return;
        }
        setPinGate(false);
        setWordGate(false);
        setError(VAULT_CONFIG_READ_MESSAGE);
      }
    })();
    return () => {
      cancelled = true;
    };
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
    setPinGate(null);
    setWordGate(null);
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
        setPinGate(null);
        setWordGate(null);
        setPinGateEpoch((n) => n + 1);
      }
    });
  }, [vault]);

  const returnToLockedGate = useCallback((message?: string | null) => {
    lockVaultSession();
    stopEphemeralJanitor();
    clearMediaVaultPreviewCache();
    setFingerprint(null);
    setNeedsIdentity(false);
    setDbStatus(null);
    setVault('locked');
    setError(message ?? null);
    // Force loading → re-reconcile so we never stick on LockScreen with a
    // stale « configuration du coffre » banner while SecureStore is sick.
    setPinGate(null);
    setWordGate(null);
    setPinGateEpoch((n) => n + 1);
  }, []);

  // Hard fail-safe: never leave vault === 'unlocking' forever.
  useEffect(() => {
    if (vault !== 'unlocking') {
      return;
    }
    const id = setTimeout(() => {
      returnToLockedGate(VAULT_OPEN_TIMEOUT_MESSAGE);
    }, VAULT_UNLOCK_OPEN_TIMEOUT_MS);
    return () => clearTimeout(id);
  }, [vault, returnToLockedGate]);

  const openReposAfterAuth = useCallback(
    async (opts: {
      profile: 'main' | 'decoy';
      wrapKeyHex?: string;
      identitySeedHex?: string;
    }): Promise<{ ok: true } | { ok: false; error: string }> => {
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
        return { ok: false, error: db.message };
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
            return { ok: false, error: 'Profil indisponible.' };
          }
          const fp = identity.fingerprint;
          wipeIdentitySecrets(identity);
          if (db.ok) {
            await seedDecoyContentIfNeeded(db.db, fp);
          }
          setFingerprint(fp);
          setNeedsIdentity(false);
          setVault('open');
          return { ok: true };
        } catch (e) {
          return {
            ok: false,
            error: e instanceof Error ? e.message : String(e),
          };
        }
      }

      const identityExists = await hasStoredIdentity();
      if (identityExists) {
        try {
          const hydrated = await hydrateIdentitySession();
          if (!hydrated) {
            const fp = await readNetworkFingerprint();
            if (fp) {
              return {
                ok: false,
                error:
                  'Impossible de charger la clé d’identité. Réessayez de déverrouiller.',
              };
            }
            setFingerprint(null);
            setNeedsIdentity(true);
          } else {
            setFingerprint(hydrated.fingerprint);
            setNeedsIdentity(false);
          }
        } catch (e) {
          return {
            ok: false,
            error: e instanceof Error ? e.message : String(e),
          };
        }
      } else {
        setFingerprint(null);
        setNeedsIdentity(true);
      }

      setVault('open');
      return { ok: true };
    },
    [],
  );

  const onPinUnlocked = useCallback(
    async (result: LockScreenUnlock | PinSetupUnlock) => {
      if ('mode' in result && result.mode === 'purged') {
        awaitingWordGuardRef.current = false;
        pendingSetupUnlockRef.current = null;
        setPinGate(false);
        setWordGate(false);
        returnToLockedGate(null);
        return;
      }

      setError(null);
      setVault('unlocking');
      markSessionUnlocked();
      try {
        // Hard cap: never leave UI on vault === 'unlocking' forever
        // (SecureStore / SQLCipher / identity hydrate hangs on some Androids).
        const opened = await withTimeout(
          openReposAfterAuth({
            profile: result.mode === 'decoy' ? 'decoy' : 'main',
            wrapKeyHex: result.wrapKeyHex,
            identitySeedHex: result.identitySeedHex,
          }),
          VAULT_UNLOCK_OPEN_TIMEOUT_MS,
          VAULT_OPEN_TIMEOUT_MESSAGE,
        );
        if (!opened.ok) {
          returnToLockedGate(opened.error);
        }
      } catch (e) {
        returnToLockedGate(e instanceof Error ? e.message : String(e));
      }
    },
    [openReposAfterAuth, returnToLockedGate],
  );

  const onVaultGateReset = useCallback(() => {
    awaitingWordGuardRef.current = false;
    pendingSetupUnlockRef.current = null;
    setVault('locked');
    setError(null);
    setPinGate(false);
    setWordGate(false);
    setPinGateEpoch((n) => n + 1);
  }, []);

  /** WordGuard setup « Retour » — PIN already wiped; show PinSetup. */
  const onBackToPinSetup = useCallback(() => {
    awaitingWordGuardRef.current = false;
    pendingSetupUnlockRef.current = null;
    setVault('locked');
    setError(null);
    setPinGate(false);
    setWordGate(false);
  }, []);

  const onPinSetupDone = useCallback((result: PinSetupUnlock) => {
    // Hold pending unlock for AFTER word-guard enroll — never open vault here.
    pendingSetupUnlockRef.current = result;
    awaitingWordGuardRef.current = true;
    setError(null);
    setVault('locked');
    setPinGate(true);
    setWordGate(false);
  }, []);

  const onWordGuardSetupDone = useCallback(() => {
    awaitingWordGuardRef.current = false;
    setWordGate(true);
    const pending = pendingSetupUnlockRef.current;
    pendingSetupUnlockRef.current = null;
    if (pending) {
      void onPinUnlocked(pending);
      return;
    }
    // Migration: PIN already existed — return to lock screen.
    setPinGateEpoch((n) => n + 1);
  }, [onPinUnlocked]);

  const onIdentityReady = useCallback((fp: string) => {
    setFingerprint(fp);
    setNeedsIdentity(false);
  }, []);

  // Motion / light-sensor overlays only while vault content is open.
  // On PIN / word-guard / lock screens they blank the UI on normal tapping
  // (Samsung accelerometer) — looked like a crash during PIN entry.
  const showVisualShield =
    vault === 'open' &&
    visual.globalMasked &&
    visual.reason !== 'background';

  // Open hub takes over the shell (no nested ScrollViews).
  if (vault === 'open' && fingerprint && !needsIdentity) {
    return (
      <View style={styles.root}>
        <VaultErrorBoundary>
          <VaultOpenPanel
            fingerprint={fingerprint}
            vaultBackend={vaultBackend}
            screenNativeReady={screen.nativeReady}
            onSessionLocked={onSessionLocked}
          />
        </VaultErrorBoundary>
        <AppSwitcherMask visible={screen.appSwitcherMasked} />
        <VisualProtectionOverlay
          visible={showVisualShield}
          reason={visual.reason}
          blurOpacity={visual.blurOpacity}
        />
      </View>
    );
  }

  // Loading PIN / word-guard config…
  if (vault === 'locked' && (pinGate === null || wordGate === null)) {
    return (
      <View style={[styles.root, styles.loading]}>
        <ActivityIndicator color={colors.primary} />
        <OxText variant="caption" muted>
          Chargement…
        </OxText>
      </View>
    );
  }

  // First-run: force PIN setup before vault opens.
  if (vault === 'locked' && pinGate === false) {
    return (
      <View style={styles.root}>
        {error ? (
          <View style={styles.gateError}>
            <OxText variant="caption" danger style={styles.gateErrorText}>
              {error}
            </OxText>
          </View>
        ) : null}
        <PinSetupScreen
          onConfigured={onPinSetupDone}
          onVaultGateReset={onVaultGateReset}
        />
        <AppSwitcherMask visible={screen.appSwitcherMasked} />
      </View>
    );
  }

  // After PIN (or migration): enroll 3-of-12 word guard.
  if (vault === 'locked' && pinGate === true && wordGate === false) {
    return (
      <View style={styles.root}>
        <WordGuardSetupScreen
          onConfigured={onWordGuardSetupDone}
          onBackToPinSetup={onBackToPinSetup}
        />
        <AppSwitcherMask visible={screen.appSwitcherMasked} />
      </View>
    );
  }

  // PIN + words gate (primary / decoy / duress) — no biometrics first, no mode hints.
  if (vault === 'locked' && pinGate === true && wordGate === true) {
    return (
      <View style={styles.root}>
        {error ? (
          <View style={styles.gateError}>
            <OxText variant="caption" danger style={styles.gateErrorText}>
              {error}
            </OxText>
          </View>
        ) : null}
        <LockScreen
          onUnlocked={(r) => void onPinUnlocked(r)}
          onVaultGateReset={onVaultGateReset}
        />
        <AppSwitcherMask visible={screen.appSwitcherMasked} />
      </View>
    );
  }

  // Full-screen unlock progress — do not fall through to the status card
  // while vault === 'unlocking' (that looked like a hung hub load).
  if (vault === 'unlocking') {
    return (
      <View style={[styles.root, styles.loading]}>
        <ActivityIndicator color={colors.primary} />
        <OxText variant="caption" muted>
          Ouverture du coffre…
        </OxText>
        {error ? (
          <OxText variant="caption" danger>
            {error}
          </OxText>
        ) : null}
        <AppSwitcherMask visible={screen.appSwitcherMasked} />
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
                  ? 'Création silencieuse…'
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

        {needsIdentity && vault === 'open' ? (
          <IdentitySetupPanel onReady={onIdentityReady} />
        ) : null}
      </OxScreen>

      <AppSwitcherMask visible={screen.appSwitcherMasked} />
      <VisualProtectionOverlay
        visible={showVisualShield}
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
  loading: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.md,
  },
  gateError: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
  },
  gateErrorText: {
    textAlign: 'center',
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
