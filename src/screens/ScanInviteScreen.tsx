import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import {
  CameraView,
  useCameraPermissions,
  type BarcodeScanningResult,
} from 'expo-camera';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { OxButton, OxText } from '../components/ui';
import { ChevronLeft } from '../components/icons/lucide';
import {
  funnyNameForFingerprint,
  getConversationRepository,
  resolveConversationTitle,
} from '../conversations';
import type { IdentityKeypair } from '../crypto/keygen';
import { sendFriendRequest, getFriendStatus } from '../friends';
import {
  acceptInviteFromScan,
  addGroupMemberFromIdentityScan,
  attachDmPeerFromIdentityScan,
  parseScannedPayload,
  startDmFromIdentityScan,
} from '../invites';
import { colors, radius, space } from '../constants/theme';

import {
  startWebQrScanLoop,
  type WebQrScanHandle,
  type WebQrScanStatus,
} from './webQrScanLoop';
import { WebQrVideo } from './WebQrVideo';

export type ScanMode =
  | { purpose: 'join' }
  | { purpose: 'attach-dm-peer'; conversationId: string }
  | { purpose: 'add-group-member'; conversationId: string };

export type ScanDoneResult = {
  message: string;
  conversationId?: string;
};

type ScanInviteScreenProps = {
  identity: IdentityKeypair;
  mode: ScanMode;
  onBack: () => void;
  onDone: (result: ScanDoneResult) => void;
};

type ViewSize = { width: number; height: number };

type PendingScan = {
  raw: string;
  label: string;
};

const SQUARE = 280;
/** Accept native QR when its center lies within this fraction of the square. */
const CENTER_TOLERANCE = 0.35;
const IS_WEB = Platform.OS === 'web';

function isReasonablyCentered(
  result: BarcodeScanningResult,
  view: ViewSize | null,
): boolean {
  if (!view || view.width <= 0 || view.height <= 0) {
    return true;
  }
  const { bounds } = result;
  if (
    !bounds ||
    !bounds.size ||
    bounds.size.width <= 0 ||
    bounds.size.height <= 0
  ) {
    return true;
  }
  const cx = bounds.origin.x + bounds.size.width / 2;
  const cy = bounds.origin.y + bounds.size.height / 2;
  const maxDx = view.width * CENTER_TOLERANCE;
  const maxDy = view.height * CENTER_TOLERANCE;
  return (
    Math.abs(cx - view.width / 2) <= maxDx &&
    Math.abs(cy - view.height / 2) <= maxDy
  );
}

/** Friendly UI label from QR payload — never raw long keys. */
function labelFromPayload(raw: string, myFingerprint: string): string {
  const parsed = parseScannedPayload(raw);
  if (parsed.type === 'identity') {
    if (parsed.bundle.identity.fingerprint === myFingerprint) {
      throw new Error('Ce QR est le vôtre.');
    }
    return funnyNameForFingerprint(parsed.bundle.identity.fingerprint);
  }
  if (parsed.bundle.kind === 'group') {
    const title = parsed.bundle.title?.trim();
    if (title) {
      return title;
    }
  }
  return funnyNameForFingerprint(parsed.bundle.inviter.fingerprint);
}

async function sendContactRequest(
  identity: IdentityKeypair,
  conversationId: string,
  displayName: string,
): Promise<string> {
  const repo = getConversationRepository();
  const conv = await repo.getConversation(conversationId);
  const peer = conv?.members.find(
    (m) => m.fingerprint !== identity.fingerprint,
  );
  if (!peer) {
    return `Discussion ouverte · ${displayName}`;
  }

  const before = await getFriendStatus(peer.fingerprint);
  if (before === 'friends') {
    return `Contact déjà enregistré · ${displayName}`;
  }
  if (before === 'outgoing') {
    return `Demande déjà envoyée · ${displayName}`;
  }

  await sendFriendRequest(identity, conversationId);
  const after = await getFriendStatus(peer.fingerprint);
  if (after === 'friends') {
    return `Contact accepté · ${displayName}`;
  }
  return `Demande de contact envoyée · ${displayName}`;
}

export function ScanInviteScreen({
  identity,
  mode,
  onBack,
  onDone,
}: ScanInviteScreenProps) {
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();
  const [busy, setBusy] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingScan | null>(null);
  const [viewSize, setViewSize] = useState<ViewSize | null>(null);
  const [webScanStatus, setWebScanStatus] = useState<WebQrScanStatus | null>(
    IS_WEB ? 'mounting' : null,
  );
  const [webScanDetail, setWebScanDetail] = useState<string | null>(null);
  const [webMirrored, setWebMirrored] = useState(false);

  const busyRef = useRef(busy);
  const pendingRef = useRef(pending);
  const webHandleRef = useRef<WebQrScanHandle | null>(null);
  const webVideoRef = useRef<HTMLVideoElement | null>(null);
  const onDecodedRef = useRef<(raw: string) => void>(() => {});
  busyRef.current = busy;
  pendingRef.current = pending;

  const finish = useCallback(
    (message: string, conversationId?: string) => {
      onDone({ message, conversationId });
    },
    [onDone],
  );

  const clearPending = useCallback(() => {
    setPending(null);
    setError(null);
  }, []);

  const onDecoded = useCallback(
    (raw: string) => {
      if (busyRef.current) {
        return;
      }
      const trimmed = raw.trim();
      if (!trimmed) {
        return;
      }
      if (pendingRef.current?.raw === trimmed) {
        return;
      }
      try {
        const label = labelFromPayload(trimmed, identity.fingerprint);
        setError(null);
        setPending({ raw: trimmed, label });
      } catch (e) {
        setPending(null);
        setError(e instanceof Error ? e.message : String(e));
      }
    },
    [identity.fingerprint],
  );
  onDecodedRef.current = onDecoded;

  const sendPending = useCallback(async () => {
    if (!pending || busy) {
      return;
    }
    setBusy(true);
    setError(null);
    const { raw, label } = pending;
    try {
      if (mode.purpose === 'join') {
        const parsed = parseScannedPayload(raw);
        if (parsed.type === 'identity') {
          const result = await startDmFromIdentityScan(raw, identity);
          const name = resolveConversationTitle(
            result.conversation,
            identity.fingerprint,
          );
          const message = await sendContactRequest(
            identity,
            result.conversation.id,
            name || label,
          );
          finish(message, result.conversation.id);
          return;
        }
        const result = await acceptInviteFromScan(raw, identity);
        const name =
          result.kind === 'dm'
            ? resolveConversationTitle(
                result.conversation,
                identity.fingerprint,
              )
            : (result.conversation.title ?? 'Groupe');
        if (result.kind === 'dm') {
          const message = await sendContactRequest(
            identity,
            result.conversation.id,
            name || label,
          );
          finish(message, result.conversation.id);
          return;
        }
        finish(
          result.alreadyJoined
            ? `Groupe déjà enregistré · ${name}`
            : `Groupe rejoint · ${name}`,
          result.conversation.id,
        );
        return;
      }

      if (mode.purpose === 'attach-dm-peer') {
        await attachDmPeerFromIdentityScan(mode.conversationId, raw, identity);
        const repo = getConversationRepository();
        const conv = await repo.getConversation(mode.conversationId);
        const name = conv
          ? resolveConversationTitle(conv, identity.fingerprint)
          : label;
        const message = await sendContactRequest(
          identity,
          mode.conversationId,
          name,
        );
        finish(message, mode.conversationId);
        return;
      }

      await addGroupMemberFromIdentityScan(mode.conversationId, raw, identity);
      finish('Membre ajouté au groupe', mode.conversationId);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(
        /relais|websocket|abonnement|hors ligne|connecté/i.test(msg)
          ? msg
          : msg || 'Échec de l’envoi de la demande.',
      );
    } finally {
      // Always clear sending UI — success path unmounts via finish/onDone.
      setBusy(false);
    }
  }, [busy, finish, identity, mode, pending]);

  const onBarcodeScanned = useCallback(
    (result: BarcodeScanningResult) => {
      if (busyRef.current || pendingRef.current) {
        return;
      }
      if (!isReasonablyCentered(result, viewSize)) {
        return;
      }
      onDecoded(result.data);
    },
    [onDecoded, viewSize],
  );

  const onSquareLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setViewSize({ width, height });
  }, []);

  const onCapturePress = useCallback(() => {
    if (busyRef.current) {
      return;
    }
    setCapturing(true);
    setError(null);
    try {
      const handle = webHandleRef.current;
      const data = handle?.captureOnce() ?? null;
      if (data) {
        onDecoded(data);
      } else {
        setError('Aucun QR détecté — recentrez et réessayez.');
      }
    } finally {
      setCapturing(false);
    }
  }, [onDecoded]);

  // Web: dedicated getUserMedia + jsQR (no expo-camera CameraView / CDN worker).
  useEffect(() => {
    if (!IS_WEB || !permission?.granted) {
      return;
    }
    const handle = startWebQrScanLoop({
      videoRef: webVideoRef,
      onDetected: (data) => {
        if (busyRef.current || pendingRef.current) {
          return;
        }
        onDecodedRef.current(data);
      },
      isActive: () => !busyRef.current && !pendingRef.current,
      onStatus: (status, detail) => {
        setWebScanStatus(status);
        setWebScanDetail(detail ?? null);
      },
      onMirrorChange: setWebMirrored,
    });
    webHandleRef.current = handle;
    return () => {
      handle.stop();
      webHandleRef.current = null;
    };
  }, [permission?.granted]);

  const title =
    mode.purpose === 'join'
      ? 'Scanner qr code'
      : mode.purpose === 'attach-dm-peer'
        ? 'Clé correspondant'
        : 'Ajouter un membre';

  const sendLabel =
    mode.purpose === 'add-group-member'
      ? 'Ajouter au groupe'
      : 'Envoyer une demande d’ajout';

  const aliasLine = pending
    ? `Alias détecté : ${pending.label}`
    : 'Centrez un QR…';

  const webHint =
    webScanStatus === 'requesting-camera' || webScanStatus === 'mounting'
      ? 'Ouverture de la caméra…'
      : webScanStatus === 'camera-error'
        ? webScanDetail ?? 'Erreur caméra'
        : webScanStatus === 'no-video'
          ? 'En attente de la caméra…'
          : null;

  if (!permission) {
    return (
      <View style={styles.fallbackRoot}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  if (!permission.granted) {
    return (
      <View style={[styles.fallbackRoot, { paddingTop: insets.top + space.lg }]}>
        <Pressable
          onPress={onBack}
          hitSlop={12}
          style={({ pressed }) => [styles.backChip, pressed && styles.pressed]}
        >
          <ChevronLeft size={20} strokeWidth={2} color={colors.primary} />
          <OxText variant="label" cyber>
            Retour
          </OxText>
        </Pressable>
        <View style={styles.permissionBody}>
          <OxText variant="title">{title}</OxText>
          <OxText variant="caption">
            La caméra est requise pour scanner un QR. Aucune autre méthode
            n’est disponible.
          </OxText>
          <OxButton
            label="Autoriser la caméra"
            onPress={() => void requestPermission()}
          />
        </View>
      </View>
    );
  }

  const useNativeBarcode = !IS_WEB;
  const canSend = Boolean(pending) && !busy;

  return (
    <View
      style={[
        styles.root,
        { paddingTop: insets.top + space.sm, paddingBottom: insets.bottom + space.lg },
      ]}
    >
      <View style={styles.topBar}>
        <Pressable
          onPress={onBack}
          hitSlop={12}
          style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
          accessibilityLabel="Retour"
        >
          <ChevronLeft size={22} strokeWidth={2} color={colors.text} />
        </Pressable>
        <OxText variant="label" style={styles.topTitle}>
          {title}
        </OxText>
        <View style={styles.iconBtnPlaceholder} />
      </View>

      <View style={styles.centerColumn}>
        <OxText
          variant="label"
          cyber={Boolean(pending)}
          style={[styles.aliasLine, !pending && styles.aliasPlaceholder]}
        >
          {aliasLine}
        </OxText>

        {IS_WEB && webHint && !pending ? (
          <OxText variant="caption" style={styles.statusHint}>
            {webHint}
          </OxText>
        ) : null}

        <View style={styles.squareFrame} onLayout={onSquareLayout}>
          <View style={styles.squareInner} collapsable={false}>
            {useNativeBarcode ? (
              <CameraView
                style={StyleSheet.absoluteFill}
                facing="back"
                barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                onBarcodeScanned={
                  !busy && !pending ? onBarcodeScanned : undefined
                }
              />
            ) : (
              <WebQrVideo videoRef={webVideoRef} mirrored={webMirrored} />
            )}
          </View>
          <View style={[styles.corner, styles.cornerTL]} pointerEvents="none" />
          <View style={[styles.corner, styles.cornerTR]} pointerEvents="none" />
          <View style={[styles.corner, styles.cornerBL]} pointerEvents="none" />
          <View style={[styles.corner, styles.cornerBR]} pointerEvents="none" />

          {IS_WEB && !pending && !busy ? (
            <View style={styles.captureRow} pointerEvents="box-none">
              <Pressable
                onPress={onCapturePress}
                disabled={capturing || webScanStatus === 'camera-error'}
                style={({ pressed }) => [
                  styles.captureBtn,
                  pressed && styles.pressed,
                ]}
                accessibilityLabel="Capturer"
              >
                {capturing ? (
                  <ActivityIndicator color={colors.text} />
                ) : (
                  <OxText variant="label">Capturer</OxText>
                )}
              </Pressable>
            </View>
          ) : null}
        </View>

        {error || webScanStatus === 'camera-error' ? (
          <View style={styles.errorBlock}>
            <OxText variant="caption" danger style={styles.errorText}>
              {error ?? webScanDetail ?? 'Erreur caméra'}
            </OxText>
            {error && pending ? (
              <OxButton
                label="Effacer"
                variant="secondary"
                onPress={clearPending}
              />
            ) : error ? (
              <OxButton
                label="Réessayer"
                variant="secondary"
                onPress={clearPending}
              />
            ) : null}
          </View>
        ) : null}

        {busy ? (
          <View style={styles.statusRow}>
            <ActivityIndicator color={colors.primary} />
            <OxText variant="caption" cyber>
              Envoi de la demande…
            </OxText>
          </View>
        ) : (
          <View style={styles.sendWrap}>
            <OxButton
              label={sendLabel}
              onPress={() => void sendPending()}
              disabled={!canSend}
            />
            {pending ? (
              <Pressable
                onPress={clearPending}
                hitSlop={8}
                style={({ pressed }) => pressed && styles.pressed}
              >
                <OxText variant="caption" style={styles.rescanLink}>
                  Scanner un autre QR
                </OxText>
              </Pressable>
            ) : null}
          </View>
        )}
      </View>
    </View>
  );
}

const CORNER = 22;
const CORNER_W = 3;

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bgPrimary,
  },
  fallbackRoot: {
    flex: 1,
    backgroundColor: colors.bgPrimary,
    paddingHorizontal: space.lg,
    gap: space.md,
  },
  permissionBody: {
    flex: 1,
    justifyContent: 'center',
    gap: space.md,
  },
  backChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    alignSelf: 'flex-start',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.md,
  },
  topTitle: {
    color: colors.text,
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  iconBtnPlaceholder: {
    width: 40,
    height: 40,
  },
  centerColumn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.lg,
    gap: space.md,
  },
  aliasLine: {
    textAlign: 'center',
    color: colors.text,
    minHeight: 22,
  },
  aliasPlaceholder: {
    color: colors.textMuted,
  },
  statusHint: {
    textAlign: 'center',
    color: colors.textSecondary,
    marginTop: -space.sm,
  },
  squareFrame: {
    width: SQUARE,
    height: SQUARE,
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: '#000',
    borderWidth: 1,
    borderColor: colors.border,
  },
  squareInner: {
    ...StyleSheet.absoluteFillObject,
  },
  corner: {
    position: 'absolute',
    width: CORNER,
    height: CORNER,
    borderColor: colors.primary,
  },
  cornerTL: {
    top: 10,
    left: 10,
    borderTopWidth: CORNER_W,
    borderLeftWidth: CORNER_W,
  },
  cornerTR: {
    top: 10,
    right: 10,
    borderTopWidth: CORNER_W,
    borderRightWidth: CORNER_W,
  },
  cornerBL: {
    bottom: 10,
    left: 10,
    borderBottomWidth: CORNER_W,
    borderLeftWidth: CORNER_W,
  },
  cornerBR: {
    bottom: 10,
    right: 10,
    borderBottomWidth: CORNER_W,
    borderRightWidth: CORNER_W,
  },
  captureRow: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 12,
    alignItems: 'center',
  },
  captureBtn: {
    minWidth: 104,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(7, 7, 9, 0.72)',
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendWrap: {
    width: '100%',
    maxWidth: 360,
    gap: space.sm,
    alignItems: 'center',
  },
  rescanLink: {
    color: colors.textSecondary,
    textAlign: 'center',
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    minHeight: 48,
  },
  errorBlock: {
    gap: space.sm,
    alignItems: 'center',
    maxWidth: 360,
  },
  errorText: {
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.7,
  },
});
