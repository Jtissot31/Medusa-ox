/**
 * Profil — minimaliste Money coPilot dark : avatar, alias, protocoles crypto, rotation de clé.
 */
import Constants from 'expo-constants';
import {
  useCallback,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import {
  BadgeCheck,
  ChevronDown,
  ChevronRight,
  Contact,
  Database,
  Globe,
  KeyRound,
  Layers,
  Lock,
  QrCode,
  Radio,
  RefreshCw,
  Route,
  Settings,
  Search,
  Shield,
  ShieldCheck,
} from '../components/icons/lucide';
import {
  OxModal,
  OxScreen,
  OxText,
} from '../components/ui';
import { shortFingerprint, type IdentityKeypair } from '../crypto';
import { colors, radius, space, typography } from '../constants/theme';
import {
  connectionLabelFr,
  describeCircuit,
  getActiveCircuit,
  getRelayClient,
  getTorProxy,
  type Circuit,
  type RelayConnectionState,
  type TorStatus,
} from '../network';
import { announceSessionKeyEpoch } from '../network/messaging';
import { getActiveVaultDb } from '../services/database/dbManager';
import {
  formatKeyAgeFr,
  getSessionKeyRotationState,
  KEY_ROTATION_INTERVAL_OPTIONS,
  maybeRotateSessionKeys,
  rotateSessionKeysNow,
  rotationIntervalLabelFr,
  setKeyRotationInterval,
  subscribeSessionKeyRotation,
  type KeyRotationInterval,
  type SessionKeyRotationState,
} from '../services/security/keyRotation';
import {
  getAliasProfile,
  regenerateAlias,
  subscribeAlias,
  warmContactService,
  type AliasProfile,
} from '../services/contactService';
import { isSecureStoreSupported } from '../storage';

export type ProfileScreenProps = {
  identity: IdentityKeypair;
  onOpenQr: () => void;
  onOpenSettings: () => void;
  onOpenSecurityProtocols: () => void;
  onOpenSecurityDeepAnalysis: () => void;
  onLock: () => void;
  /** Extra scroll padding so content clears the floating tab bar. */
  contentBottomPad?: number;
};

function relayStatusFr(state: RelayConnectionState): {
  detail: string;
  ok: boolean;
  warn: boolean;
} {
  switch (state) {
    case 'subscribed':
    case 'connected':
      return { detail: connectionLabelFr(state), ok: true, warn: false };
    case 'connecting':
      return { detail: 'Connexion…', ok: false, warn: true };
    case 'error':
      return { detail: 'Dégradé', ok: false, warn: true };
    default:
      return { detail: 'Hors ligne', ok: false, warn: false };
  }
}

function onionStatusFr(
  circuit: Circuit | null,
  relayState: RelayConnectionState,
): { detail: string; ok: boolean; warn: boolean } {
  const relayLive =
    relayState === 'connected' || relayState === 'subscribed';
  if (circuit && relayLive) {
    return {
      detail: `3 hops · ${describeCircuit(circuit)}`,
      ok: true,
      warn: false,
    };
  }
  if (circuit) {
    return {
      detail: '3 hops · circuit prêt, relais hors ligne',
      ok: false,
      warn: true,
    };
  }
  if (relayLive) {
    return {
      detail: 'Relais connecté · circuit non construit',
      ok: false,
      warn: true,
    };
  }
  return { detail: 'Inactif', ok: false, warn: false };
}

function torRowFr(status: TorStatus): {
  detail: string;
  ok: boolean;
  warn: boolean;
} {
  if (status.torActive) {
    return { detail: status.detailFr, ok: true, warn: false };
  }
  if (status.state === 'bootstrapping') {
    return { detail: status.detailFr, ok: false, warn: true };
  }
  // Honest: custom onion still works; Tor is optional.
  return { detail: status.detailFr, ok: false, warn: true };
}

/** SQLCipher / SecureStore — honest about web & Expo Go limits. */
function localStorageStatusFr(): {
  detail: string;
  ok: boolean;
  warn: boolean;
} {
  const secure = isSecureStoreSupported();
  if (Platform.OS === 'web') {
    return {
      detail: 'Limité — localStorage / mémoire',
      ok: false,
      warn: true,
    };
  }
  if (Constants.appOwnership === 'expo') {
    return {
      detail: secure
        ? 'SecureStore actif · SQLCipher indisponible (Expo Go)'
        : 'Limité (Expo Go)',
      ok: false,
      warn: true,
    };
  }
  const dbOpen = getActiveVaultDb() != null;
  if (secure && dbOpen) {
    return { detail: 'Actif', ok: true, warn: false };
  }
  if (secure) {
    return {
      detail: 'SecureStore actif · SQLCipher non ouvert',
      ok: true,
      warn: true,
    };
  }
  return { detail: 'Indisponible', ok: false, warn: false };
}

type StatusToneProps = {
  icon: typeof ShieldCheck;
  label: string;
  detail: string;
  ok?: boolean;
  warn?: boolean;
  onPress?: () => void;
  trailing?: ReactNode;
  compact?: boolean;
};

function StatusLine({
  icon: Icon,
  label,
  detail,
  ok,
  warn,
  onPress,
  trailing,
  compact,
}: StatusToneProps) {
  const tone = warn
    ? colors.statusWarning
    : ok
      ? colors.primary
      : colors.textMuted;
  const iconSize = compact ? 14 : 18;
  const box = compact ? styles.statusIconCompact : styles.statusIcon;
  const inner = (
    <View style={[styles.statusRow, compact && styles.statusRowCompact]}>
      <View style={[box, { borderColor: tone + '44' }]}>
        <Icon size={iconSize} strokeWidth={2} color={tone} />
      </View>
      <View style={styles.statusText}>
        <OxText variant={compact ? 'caption' : 'label'}>{label}</OxText>
        <OxText variant="caption" muted numberOfLines={compact ? 2 : 3}>
          {detail}
        </OxText>
      </View>
      {trailing}
      {onPress && !trailing ? (
        <OxText variant="caption" style={styles.statusAction}>
          Régler
        </OxText>
      ) : null}
    </View>
  );
  if (!onPress) {
    return inner;
  }
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => pressed && styles.pressed}
    >
      {inner}
    </Pressable>
  );
}

function SlimAction({
  icon: Icon,
  title,
  onPress,
  danger,
}: {
  icon: typeof QrCode;
  title: string;
  onPress: () => void;
  danger?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.slimRow, pressed && styles.pressed]}
    >
      <Icon
        size={18}
        strokeWidth={2}
        color={danger ? colors.danger : colors.textSecondary}
      />
      <OxText
        variant="label"
        danger={danger}
        style={styles.slimTitle}
        numberOfLines={1}
      >
        {title}
      </OxText>
    </Pressable>
  );
}

export function ProfileScreen({
  identity,
  onOpenQr,
  onOpenSettings,
  onOpenSecurityProtocols,
  onOpenSecurityDeepAnalysis,
  onLock,
  contentBottomPad,
}: ProfileScreenProps) {
  const [profile, setProfile] = useState<AliasProfile | null>(null);
  const [relayState, setRelayState] =
    useState<RelayConnectionState>('disconnected');
  const [circuit, setCircuit] = useState<Circuit | null>(() =>
    getActiveCircuit(),
  );
  const [torStatus, setTorStatus] = useState<TorStatus>(() =>
    getTorProxy().getStatus(),
  );
  const [torAssistBusy, setTorAssistBusy] = useState(false);
  const [wagonDetail, setWagonDetail] = useState(
    () => getRelayClient().getObfuscationStatusFr(),
  );
  const [protocolsOpen, setProtocolsOpen] = useState(false);
  const [rotation, setRotation] = useState<SessionKeyRotationState | null>(
    null,
  );
  const [rotationModal, setRotationModal] = useState(false);
  const [aliasBusy, setAliasBusy] = useState(false);
  const [nowTick, setNowTick] = useState(Date.now());

  const reloadAlias = useCallback(async () => {
    setProfile(await getAliasProfile());
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await warmContactService();
      if (!cancelled) {
        await reloadAlias();
      }
      const before = await getSessionKeyRotationState();
      const after = await maybeRotateSessionKeys();
      if (!cancelled) {
        setRotation(after);
        if (after.epoch > before.epoch) {
          void announceSessionKeyEpoch(identity, after.epoch).catch(() => {});
        }
      }
    })();
    const unsubAlias = subscribeAlias((next) => {
      if (!cancelled) {
        setProfile(next);
      }
    });
    const unsubRot = subscribeSessionKeyRotation((next) => {
      if (!cancelled) {
        setRotation(next);
      }
    });
    return () => {
      cancelled = true;
      unsubAlias();
      unsubRot();
    };
  }, [identity, reloadAlias]);

  useEffect(() => {
    const client = getRelayClient();
    setRelayState(client.getState());
    setCircuit(getActiveCircuit());
    setWagonDetail(client.getObfuscationStatusFr());
    const unsubRelay = client.subscribe((ev) => {
      if (ev.type === 'state') {
        setRelayState(ev.state);
        setCircuit(getActiveCircuit());
        setWagonDetail(client.getObfuscationStatusFr());
      } else if (ev.type === 'circuit') {
        setCircuit(ev.circuit);
      }
    });
    const unsubTor = getTorProxy().subscribe(setTorStatus);
    void getTorProxy().bootstrap();
    const wagonTick = setInterval(() => {
      setWagonDetail(client.getObfuscationStatusFr());
    }, 2_000);
    return () => {
      unsubRelay();
      unsubTor();
      clearInterval(wagonTick);
    };
  }, []);

  useEffect(() => {
    const id = setInterval(() => setNowTick(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  const alias = profile?.alias?.trim() || '—';
  const fpShort = shortFingerprint(identity.fingerprint);
  const relay = relayStatusFr(relayState);
  const onion = onionStatusFr(circuit, relayState);
  const tor = torRowFr(torStatus);
  const localStore = localStorageStatusFr();
  const showTorAssist = Platform.OS !== 'web' && !torStatus.torActive;

  const onEnableTorOrbot = useCallback(() => {
    if (Platform.OS === 'web' || torAssistBusy) {
      return;
    }
    setTorAssistBusy(true);
    void getTorProxy()
      .enableOrbotAssist()
      .then(setTorStatus)
      .finally(() => setTorAssistBusy(false));
  }, [torAssistBusy]);
  const keyAge = rotation
    ? formatKeyAgeFr(rotation.keyCreatedAt, nowTick)
    : '…';
  const rotationLabel = rotation
    ? rotationIntervalLabelFr(rotation.interval)
    : '…';
  const protocolsSummary = onion.ok
    ? tor.ok
      ? 'E2EE · oignon · Tor'
      : 'E2EE · oignon actif'
    : relay.ok
      ? 'E2EE · relais connecté'
      : 'E2EE actif';

  const onRefreshAlias = async () => {
    if (aliasBusy) {
      return;
    }
    setAliasBusy(true);
    try {
      await regenerateAlias();
    } finally {
      setAliasBusy(false);
    }
  };

  const onPickInterval = async (interval: KeyRotationInterval) => {
    const prevEpoch = rotation?.epoch ?? 0;
    const next = await setKeyRotationInterval(interval);
    setRotation(next);
    setRotationModal(false);
    if (next.epoch > prevEpoch) {
      void announceSessionKeyEpoch(identity, next.epoch).catch(() => {});
    }
  };

  const onRotateNow = async () => {
    const next = await rotateSessionKeysNow();
    setRotation(next);
    setRotationModal(false);
    void announceSessionKeyEpoch(identity, next.epoch).catch(() => {});
  };

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Text style={styles.brand}>Profil</Text>
      </View>

      <OxScreen
        contentStyle={
          contentBottomPad != null
            ? {
                paddingTop: space.xs,
                gap: space.xl,
                paddingBottom: contentBottomPad,
              }
            : styles.scrollContent
        }
      >
        <View style={styles.identityBlock}>
          <View style={styles.avatarCircle}>
            <Contact size={40} strokeWidth={1.75} color={colors.textSecondary} />
          </View>
          <Pressable
            onPress={onRefreshAlias}
            disabled={aliasBusy}
            style={({ pressed }) => pressed && styles.pressed}
          >
            <OxText variant="title" style={styles.alias}>
              {alias}
            </OxText>
            <OxText variant="caption" muted style={styles.aliasHint}>
              {aliasBusy ? 'Nouvel alias…' : 'Appuyer pour régénérer l’alias'}
            </OxText>
          </Pressable>
          <OxText variant="mono" style={styles.fpTiny} muted>
            {fpShort}
          </OxText>
        </View>

        <View style={styles.statusBlock}>
          <StatusLine
            icon={ShieldCheck}
            label="Protocoles"
            detail={protocolsSummary}
            ok
            onPress={() => setProtocolsOpen((v) => !v)}
            trailing={
              protocolsOpen ? (
                <ChevronDown
                  size={18}
                  strokeWidth={2}
                  color={colors.textMuted}
                />
              ) : (
                <ChevronRight
                  size={18}
                  strokeWidth={2}
                  color={colors.textMuted}
                />
              )
            }
          />
          {protocolsOpen ? (
            <View style={styles.protocolList}>
              <StatusLine
                icon={Layers}
                label="Routage en oignon"
                detail={onion.detail}
                ok={onion.ok}
                warn={onion.warn}
                compact
              />
              <StatusLine
                icon={Globe}
                label="Tor"
                detail={
                  torAssistBusy ? 'Tor — activation Orbot…' : tor.detail
                }
                ok={tor.ok}
                warn={tor.warn}
                compact
              />
              <StatusLine
                icon={Route}
                label="Train & wagons"
                detail={wagonDetail}
                ok={relay.ok}
                warn={!relay.ok}
                compact
              />
              <StatusLine
                icon={ShieldCheck}
                label="Canal E2EE"
                detail="X25519 ECDH · Sender Keys (groupes)"
                ok
                compact
              />
              <StatusLine
                icon={RefreshCw}
                label="Double Ratchet / PQ hybride"
                detail="Module + tests · non câblé aux DM live"
                ok={false}
                warn
                compact
              />
              <StatusLine
                icon={Lock}
                label="AES-256-GCM"
                detail="Messages / média"
                ok
                compact
              />
              <StatusLine
                icon={BadgeCheck}
                label="Identité Ed25519"
                detail="Actif"
                ok
                compact
              />
              <StatusLine
                icon={Radio}
                label="WebSocket / relais"
                detail={relay.detail}
                ok={relay.ok}
                warn={relay.warn}
                compact
              />
              <StatusLine
                icon={Database}
                label="SQLCipher / SecureStore"
                detail={localStore.detail}
                ok={localStore.ok}
                warn={localStore.warn}
                compact
              />
            </View>
          ) : null}
          <StatusLine
            icon={KeyRound}
            label="Clé de session"
            detail={`Depuis ${keyAge} · ${rotationLabel}`}
            ok
            onPress={() => setRotationModal(true)}
          />
        </View>

        <View style={styles.actionsBlock}>
          <SlimAction icon={QrCode} title="Mon QR" onPress={onOpenQr} />
          {showTorAssist ? (
            <SlimAction
              icon={Globe}
              title={
                torAssistBusy ? 'Activation Tor…' : 'Activer Tor (Orbot)'
              }
              onPress={onEnableTorOrbot}
            />
          ) : null}
          <SlimAction
            icon={Shield}
            title="Protocoles de sécurité"
            onPress={onOpenSecurityProtocols}
          />
          <SlimAction
            icon={Search}
            title="Analyse approfondie"
            onPress={onOpenSecurityDeepAnalysis}
          />
          <SlimAction
            icon={Settings}
            title="Paramètres & sécurité"
            onPress={onOpenSettings}
          />
          <SlimAction
            icon={Lock}
            title="Verrouiller"
            onPress={onLock}
            danger
          />
        </View>
      </OxScreen>

      <OxModal
        visible={rotationModal}
        title="Rotation automatique"
        message="Fait tourner la clé de session DM (pas l’identité / QR). Les anciennes époques restent locales pour déchiffrer l’historique — contacts et conversations sont conservés."
        onClose={() => setRotationModal(false)}
        secondaryLabel="Fermer"
      >
        <View style={styles.intervalList}>
          {KEY_ROTATION_INTERVAL_OPTIONS.map((opt) => {
            const selected = rotation?.interval === opt.value;
            return (
              <Pressable
                key={opt.value}
                onPress={() => void onPickInterval(opt.value)}
                style={[
                  styles.intervalRow,
                  selected && styles.intervalSelected,
                ]}
              >
                <OxText variant="label">{opt.label}</OxText>
                {selected ? (
                  <OxText variant="caption" style={styles.intervalCheck}>
                    Actif
                  </OxText>
                ) : null}
              </Pressable>
            );
          })}
          <Pressable
            onPress={() => void onRotateNow()}
            style={styles.intervalRow}
          >
            <OxText variant="label">Tourner la clé maintenant</OxText>
            <OxText variant="caption" muted>
              Époque {(rotation?.epoch ?? 0) + 1}
            </OxText>
          </Pressable>
        </View>
      </OxModal>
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
  },
  brand: {
    color: colors.text,
    fontSize: typography.size.xl,
    fontFamily: typography.fontFamilyHeavy,
    letterSpacing: -0.4,
  },
  scrollContent: {
    paddingTop: space.xs,
    gap: space.xl,
  },
  identityBlock: {
    alignItems: 'center',
    gap: space.sm,
    paddingTop: space.md,
    paddingBottom: space.sm,
  },
  avatarCircle: {
    width: 96,
    height: 96,
    borderRadius: 48,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceElevated,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: space.sm,
  },
  alias: {
    textAlign: 'center',
    letterSpacing: -0.3,
  },
  aliasHint: {
    textAlign: 'center',
    marginTop: 2,
  },
  fpTiny: {
    marginTop: space.xs,
    fontSize: typography.micro,
    opacity: 0.55,
  },
  statusBlock: {
    gap: space.lg,
    paddingHorizontal: space.xs,
  },
  protocolList: {
    gap: space.md,
    paddingLeft: space.sm,
    marginTop: -space.sm,
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: colors.borderSubtle,
    marginLeft: 17,
    paddingVertical: space.xs,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  statusRowCompact: {
    gap: space.sm,
  },
  statusIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
  },
  statusIconCompact: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
  },
  statusText: {
    flex: 1,
    gap: 2,
  },
  statusAction: {
    color: colors.primary,
  },
  actionsBlock: {
    gap: 0,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSubtle,
    paddingTop: space.sm,
  },
  slimRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.md,
    paddingHorizontal: space.xs,
  },
  slimTitle: {
    flex: 1,
  },
  pressed: {
    opacity: 0.72,
  },
  intervalList: {
    gap: space.sm,
  },
  intervalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: space.md,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  intervalSelected: {
    borderColor: colors.primary,
    backgroundColor: colors.primaryMuted,
  },
  intervalCheck: {
    color: colors.primary,
  },
});
