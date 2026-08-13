import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Shield,
  User,
  Volume2,
} from '../components/icons/lucide';

import { RemoteCallAudio } from '../components/call/RemoteCallAudio';
import { OxText } from '../components/ui';
import { fingerprintsEqual } from '../crypto';
import type { IdentityKeypair } from '../crypto';
import { getRelayClient, type RelayConnectionState } from '../network';
import {
  ANONYMIZATION_MODES,
  getWebRtcCallSession,
  isExpoGo,
  modeLabelFr,
  subscribeCallSignals,
  type AnonymizationMode,
  type CallSessionSnapshot,
} from '../services';
import { colors, radius, space, typography } from '../constants/theme';

export type AudioCallScreenProps = {
  conversationId: string;
  peerFingerprint: string;
  peerLabel: string;
  identity: IdentityKeypair;
  /** true = we initiated the call */
  outgoing?: boolean;
  /** User already tapped Répondre on the global popup */
  acceptedFromPopup?: boolean;
  onBack: () => void;
};

const AVATAR_SIZE = 112;
const CONTROL_SIZE = 64;
const HANGUP_SIZE = 72;

export function AudioCallScreen({
  conversationId,
  peerFingerprint,
  peerLabel,
  identity,
  outgoing = true,
  acceptedFromPopup = false,
  onBack,
}: AudioCallScreenProps) {
  const insets = useSafeAreaInsets();
  const session = useMemo(() => getWebRtcCallSession(), []);
  const [snapshot, setSnapshot] = useState<CallSessionSnapshot>(() => session.snapshot());
  const [muted, setMuted] = useState(false);
  const [speaker, setSpeaker] = useState(false);
  const [incomingRing, setIncomingRing] = useState(!outgoing && !acceptedFromPopup);
  const [relayState, setRelayState] = useState<RelayConnectionState>('disconnected');

  useEffect(() => {
    const client = getRelayClient();
    return client.subscribe((ev) => {
      if (ev.type === 'state') {
        setRelayState(ev.state);
      }
    });
  }, []);

  useEffect(() => {
    session.attachIdentity(identity);
    return session.subscribe(setSnapshot);
  }, [identity, session]);

  useEffect(() => {
    if (outgoing || !acceptedFromPopup) {
      return;
    }
    void session.answerIncomingCall();
  }, [acceptedFromPopup, outgoing, session]);

  useEffect(() => {
    if (!outgoing) {
      return;
    }
    void (async () => {
      try {
        await session.startOutgoingCall(conversationId);
      } catch (e) {
        setSnapshot((s) => ({
          ...s,
          error: e instanceof Error ? e.message : String(e),
          state: 'failed',
        }));
      }
    })();
  }, [conversationId, outgoing, session]);

  useEffect(() => {
    if (!outgoing) {
      return;
    }
    if (snapshot.state === 'ended') {
      onBack();
    }
  }, [snapshot.state, outgoing, onBack]);

  useEffect(() => {
    return subscribeCallSignals((signal) => {
      if (
        signal.conversationId === conversationId &&
        fingerprintsEqual(signal.fromFingerprint, peerFingerprint) &&
        signal.type === 'ring' &&
        !outgoing
      ) {
        setIncomingRing(true);
      }
    });
  }, [conversationId, outgoing, peerFingerprint]);

  const onAccept = useCallback(async () => {
    setIncomingRing(false);
    await session.answerIncomingCall();
  }, [session]);

  const onEnd = useCallback(async () => {
    if (!outgoing && incomingRing) {
      await session.rejectCall();
    } else {
      await session.endCall();
    }
    onBack();
  }, [incomingRing, onBack, outgoing, session]);

  const onToggleMode = useCallback(
    async (mode: AnonymizationMode) => {
      await session.setAnonymizationMode(mode);
    },
    [session],
  );

  const onToggleMute = useCallback(() => {
    const next = !muted;
    setMuted(next);
    session.setMuted(next);
  }, [muted, session]);

  const displayName = peerLabel.trim() || 'Contact mystère';

  const statusLabel = callStatusFr(snapshot, incomingRing, outgoing, relayState);
  const isIncoming = incomingRing && snapshot.state === 'ringing' && !outgoing;
  const mediaActive =
    snapshot.nativeAvailable &&
    (snapshot.state === 'connected' || snapshot.connectionState === 'connected');

  return (
    <View style={[styles.root, { paddingTop: insets.top + space.xs }]}>
      <RemoteCallAudio stream={snapshot.remoteStream} muted={!speaker} />
      <View style={styles.center}>
        <View style={styles.avatar}>
          <User size={48} strokeWidth={1.75} color={colors.textSecondary} />
        </View>

        <Text style={styles.displayName}>{displayName}</Text>

        <Text style={[styles.status, snapshot.error && styles.statusError]}>
          {statusLabel}
        </Text>

        <View style={styles.modeRow}>
          {ANONYMIZATION_MODES.map((mode) => {
            const selected = snapshot.anonymizationMode === mode;
            return (
              <Pressable
                key={mode}
                onPress={() => void onToggleMode(mode)}
                style={[styles.modeChip, selected && styles.modeChipSelected]}
                accessibilityRole="button"
                accessibilityState={{ selected }}
              >
                <Text style={[styles.modeChipLabel, selected && styles.modeChipLabelSelected]}>
                  {modeLabelFr(mode)}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {snapshot.anonymizerStatus && snapshot.anonymizerStatus !== '—' ? (
          <Text
            style={[
              styles.anonymizerStatus,
              snapshot.anonymizerIsStub && styles.anonymizerStatusStub,
            ]}
          >
            {snapshot.anonymizerStatus}
          </Text>
        ) : null}

        <View style={styles.secureHint}>
          <Shield size={14} strokeWidth={2} color={colors.textMuted} />
          <OxText variant="caption" muted>
            Chiffré
          </OxText>
        </View>

        {isExpoGo && !mediaActive && snapshot.state !== 'idle' && snapshot.state !== 'ended' ? (
          <Text style={styles.expoGoNote}>
            Audio indisponible dans Expo Go. Utilisez expo run:android ou testez sur le web
            (expo start --web). La signalisation chiffrée reste active.
          </Text>
        ) : null}
      </View>

      <View style={[styles.controls, { paddingBottom: insets.bottom + space.lg }]}>
        {isIncoming ? (
          <View style={styles.controlRow}>
            <CallControl
              label="Refuser"
              onPress={() => void onEnd()}
              icon={<PhoneOff size={28} strokeWidth={2} color={colors.text} />}
              variant="hangup"
              size={HANGUP_SIZE}
              accessibilityLabel="Refuser l'appel"
            />
            <CallControl
              label="Répondre"
              onPress={() => void onAccept()}
              icon={<Phone size={28} strokeWidth={2} color={colors.background} />}
              variant="accept"
              size={HANGUP_SIZE}
              accessibilityLabel="Répondre"
            />
          </View>
        ) : (
          <View style={styles.controlRow}>
            <CallControl
              label={muted ? 'Rétablir' : 'Muet'}
              onPress={onToggleMute}
              icon={
                muted ? (
                  <MicOff size={26} strokeWidth={2} color={colors.text} />
                ) : (
                  <Mic size={26} strokeWidth={2} color={colors.text} />
                )
              }
              active={muted}
              accessibilityLabel={muted ? 'Activer le micro' : 'Couper le micro'}
            />
            <CallControl
              label="Raccrocher"
              onPress={() => void onEnd()}
              icon={<PhoneOff size={28} strokeWidth={2} color={colors.text} />}
              variant="hangup"
              size={HANGUP_SIZE}
              accessibilityLabel="Terminer l'appel"
            />
            <CallControl
              label="HP"
              onPress={() => setSpeaker((s) => !s)}
              icon={<Volume2 size={26} strokeWidth={2} color={colors.text} />}
              active={speaker}
              accessibilityLabel="Haut-parleur"
            />
          </View>
        )}
      </View>
    </View>
  );
}

type CallControlProps = {
  label: string;
  onPress: () => void;
  icon: ReactNode;
  active?: boolean;
  variant?: 'default' | 'hangup' | 'accept';
  size?: number;
  accessibilityLabel: string;
};

function CallControl({
  label,
  onPress,
  icon,
  active,
  variant = 'default',
  size = CONTROL_SIZE,
  accessibilityLabel,
}: CallControlProps) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={styles.controlWrap}
    >
      <View
        style={[
          styles.controlBtn,
          { width: size, height: size, borderRadius: size / 2 },
          variant === 'default' && active && styles.controlBtnActive,
          variant === 'hangup' && styles.controlBtnHangup,
          variant === 'accept' && styles.controlBtnAccept,
        ]}
      >
        {icon}
      </View>
      <Text style={styles.controlLabel}>{label}</Text>
    </Pressable>
  );
}

function callStatusFr(
  snap: CallSessionSnapshot,
  incomingRing: boolean,
  outgoing: boolean,
  relayState: RelayConnectionState,
): string {
  if (snap.error) {
    return snap.error;
  }
  if (
    outgoing &&
    snap.state !== 'connected' &&
    snap.state !== 'failed' &&
    (relayState === 'connecting' || relayState === 'disconnected')
  ) {
    return 'Connexion au relais…';
  }
  switch (snap.state) {
    case 'ringing':
      if (incomingRing && !outgoing) {
        return 'Appel entrant…';
      }
      return outgoing ? 'En attente du correspondant…' : 'Sonnerie…';
    case 'connecting':
      return outgoing ? 'Appel en cours…' : 'Connexion sécurisée…';
    case 'connected':
      if (
        snap.connectionState === 'disconnected' ||
        (snap.nativeAvailable &&
          snap.connectionState !== 'connected' &&
          snap.connectionState !== 'simulated' &&
          !snap.remoteStream)
      ) {
        return 'Reconnexion…';
      }
      if (snap.nativeAvailable && (snap.remoteStream || snap.connectionState === 'connected')) {
        return 'En communication';
      }
      if (isExpoGo) {
        return 'Signalisation active — build dev requis pour l’audio';
      }
      return 'Connexion en cours…';
    case 'failed':
      return 'Échec de l’appel';
    case 'ended':
      return 'Appel terminé';
    default:
      return outgoing ? 'Appel en cours…' : 'Initialisation…';
  }
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.background,
    paddingHorizontal: space.lg,
    justifyContent: 'space-between',
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    paddingBottom: space.xl,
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
  status: {
    color: colors.textSecondary,
    fontSize: typography.body,
    fontFamily: typography.fontFamilyMedium,
    marginTop: space.md,
    textAlign: 'center',
  },
  statusError: {
    color: colors.danger,
  },
  modeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: space.sm,
    marginTop: space.xl,
  },
  modeChip: {
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.input,
    backgroundColor: colors.input,
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeChipSelected: {
    backgroundColor: colors.surfaceElevated,
  },
  modeChipLabel: {
    color: colors.textMuted,
    fontSize: typography.meta,
    fontFamily: typography.fontFamilyMedium,
  },
  modeChipLabelSelected: {
    color: colors.text,
    fontFamily: typography.fontFamilySemi,
  },
  anonymizerStatus: {
    marginTop: space.sm,
    textAlign: 'center',
    color: colors.textMuted,
    fontSize: typography.meta,
    fontFamily: typography.fontFamily,
    paddingHorizontal: space.md,
    lineHeight: 18,
  },
  anonymizerStatusStub: {
    color: colors.warning,
  },
  secureHint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    marginTop: space.lg,
    opacity: 0.7,
  },
  expoGoNote: {
    marginTop: space.md,
    textAlign: 'center',
    opacity: 0.75,
    paddingHorizontal: space.md,
    lineHeight: 18,
    color: colors.textMuted,
    fontSize: typography.meta,
    fontFamily: typography.fontFamily,
  },
  controls: {
    alignItems: 'center',
  },
  controlRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'center',
    gap: space.xxl,
  },
  controlWrap: {
    alignItems: 'center',
    gap: space.sm,
    minWidth: 72,
  },
  controlBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceElevated,
  },
  controlBtnActive: {
    backgroundColor: colors.scopeActive,
  },
  controlBtnHangup: {
    backgroundColor: colors.danger,
  },
  controlBtnAccept: {
    backgroundColor: colors.primary,
  },
  controlLabel: {
    color: colors.textMuted,
    fontSize: typography.micro,
    fontFamily: typography.fontFamily,
    textAlign: 'center',
  },
});
