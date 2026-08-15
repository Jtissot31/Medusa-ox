/**
 * Chat bubble viewer for OXMEDIA:1 / OXMEDIA:2 hermetic payloads.
 * Optimistic placeholder + progress; decrypt to RAM; wipe on dismiss.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import { FileText, Image as ImageIcon, Lock, Mic, Video, X } from '../icons/lucide';

import { HoldToRevealMessage } from './HoldToRevealMessage';
import { base64ToBytes, wipeBytes } from '../../crypto/bytes';
import { colors, radius, space, typography } from '../../constants/theme';
import { noSelectTextStyle } from '../../security/clipboardGuard';
import {
  isAnyMediaMessage,
  materializeHermeticPlaintext,
  mediaMessageLabelFr,
  parseHermeticMediaMessage,
} from '../../services/media';
import {
  decodeMediaSafely,
  disposeSafeMedia,
  type SafeDecodedMedia,
} from '../../services/security';
import { parseVaultMediaMessage, type MediaKind } from '../../vault';

export type HermeticMediaViewerProps = {
  body: string;
  mine: boolean;
  timeLabel: string;
  /** Outbound upload / encrypt progress 0..1 (optimistic UI). */
  transferProgress?: number | null;
  /** Global visual-protection force mask. */
  forceMasked?: boolean;
};

type LoadState = 'idle' | 'loading' | 'ready' | 'error';

function placeholderColor(body: string): string {
  const hermetic = parseHermeticMediaMessage(body);
  if (hermetic?.placeholder && /^#[0-9A-Fa-f]{6}$/.test(hermetic.placeholder)) {
    return hermetic.placeholder;
  }
  return colors.surfaceElevated;
}

function MediaKindIcon({ kind }: { kind: MediaKind }) {
  if (kind === 'video') {
    return <Video size={22} color={colors.textMuted} strokeWidth={1.75} />;
  }
  if (kind === 'audio') {
    return <Mic size={22} color={colors.textMuted} strokeWidth={1.75} />;
  }
  if (kind === 'file') {
    return <FileText size={22} color={colors.textMuted} strokeWidth={1.75} />;
  }
  return <ImageIcon size={22} color={colors.textMuted} strokeWidth={1.75} />;
}

function FullscreenVideo({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, (p) => {
    p.loop = false;
    p.play();
  });
  return <VideoView player={player} style={styles.fullMedia} nativeControls />;
}

export function HermeticMediaViewer({
  body,
  mine,
  timeLabel,
  transferProgress = null,
  forceMasked = false,
}: HermeticMediaViewerProps) {
  const label = useMemo(
    () => mediaMessageLabelFr(body) ?? 'Média sécurisé',
    [body],
  );
  const kind = useMemo(() => {
    const h = parseHermeticMediaMessage(body);
    if (h) {
      return h.kind;
    }
    return parseVaultMediaMessage(body)?.kind ?? 'file';
  }, [body]);

  const [open, setOpen] = useState(false);
  const [loadState, setLoadState] = useState<LoadState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [safe, setSafe] = useState<SafeDecodedMedia | null>(null);
  const [progress, setProgress] = useState(0);
  const safeRef = useRef<SafeDecodedMedia | null>(null);

  const dispose = useCallback(() => {
    disposeSafeMedia(safeRef.current);
    safeRef.current = null;
    setSafe(null);
  }, []);

  useEffect(() => () => dispose(), [dispose]);

  const loadMedia = useCallback(async () => {
    dispose();
    setLoadState('loading');
    setError(null);
    setProgress(0.05);
    try {
      const hermetic = parseHermeticMediaMessage(body);
      let plain: Uint8Array;
      let claimedKind = kind;

      if (hermetic) {
        plain = await materializeHermeticPlaintext(hermetic, setProgress);
        claimedKind = hermetic.kind;
      } else {
        const v1 = parseVaultMediaMessage(body);
        if (!v1) {
          throw new Error('Payload média invalide.');
        }
        plain = base64ToBytes(v1.dataBase64);
        claimedKind = v1.kind;
        setProgress(0.5);
      }

      const decoded = await decodeMediaSafely(plain, claimedKind);
      wipeBytes(plain);
      safeRef.current = decoded;
      setSafe(decoded);
      setProgress(1);
      setLoadState('ready');
    } catch (e) {
      setLoadState('error');
      setError(e instanceof Error ? e.message : 'Échec du déchiffrement média.');
    }
  }, [body, dispose, kind]);

  const onOpen = useCallback(() => {
    setOpen(true);
    void loadMedia();
  }, [loadMedia]);

  const onClose = useCallback(() => {
    setOpen(false);
    dispose();
    setLoadState('idle');
    setError(null);
    setProgress(0);
  }, [dispose]);

  const showTransfer =
    typeof transferProgress === 'number' &&
    transferProgress >= 0 &&
    transferProgress < 1;

  return (
    <>
      <HoldToRevealMessage
        forceMasked={forceMasked}
        onLongPressAction={onOpen}
        maskColor={mine ? colors.bubbleOut : colors.bubbleIn}
        style={[styles.row, mine ? styles.rowOut : styles.rowIn]}
        contentContainerStyle={styles.revealWrap}
      >
        <View style={[styles.bubble, mine ? styles.bubbleOut : styles.bubbleIn]}>
          <View
            style={[
              styles.placeholder,
              { backgroundColor: placeholderColor(body) },
            ]}
          >
            <View style={styles.placeholderInner}>
              <Lock size={14} color={colors.primary} strokeWidth={2} />
              <MediaKindIcon kind={kind} />
            </View>
            {showTransfer ? (
              <View style={styles.progressTrack}>
                <View
                  style={[
                    styles.progressFill,
                    { width: `${Math.round(transferProgress * 100)}%` },
                  ]}
                />
              </View>
            ) : null}
          </View>
          <Text selectable={false} style={[styles.label, noSelectTextStyle]}>
            {label}
          </Text>
          <Text selectable={false} style={[styles.time, noSelectTextStyle]}>
            {timeLabel}
          </Text>
        </View>
      </HoldToRevealMessage>

      <Modal
        visible={open}
        animationType="fade"
        transparent
        onRequestClose={onClose}
      >
        <View style={styles.modalRoot}>
          <Pressable style={styles.closeBtn} onPress={onClose} hitSlop={12}>
            <X size={22} color={colors.text} strokeWidth={2} />
          </Pressable>

          {loadState === 'loading' ? (
            <View style={styles.center}>
              <ActivityIndicator color={colors.primary} size="large" />
              <Text style={styles.modalHint}>
                Déchiffrement… {Math.round(progress * 100)}%
              </Text>
              <View style={styles.progressTrackWide}>
                <View
                  style={[
                    styles.progressFill,
                    { width: `${Math.round(progress * 100)}%` },
                  ]}
                />
              </View>
            </View>
          ) : null}

          {loadState === 'error' ? (
            <View style={styles.center}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          {loadState === 'ready' && safe ? (
            <View style={styles.center}>
              {safe.kind === 'image' && safe.displayUri ? (
                <Image
                  source={{ uri: safe.displayUri }}
                  style={styles.fullMedia}
                  resizeMode="contain"
                />
              ) : null}
              {safe.kind === 'video' && safe.displayUri ? (
                <FullscreenVideo uri={safe.displayUri} />
              ) : null}
              {safe.kind === 'audio' ? (
                <View style={styles.fileBox}>
                  <Mic size={36} color={colors.text} strokeWidth={1.5} />
                  <Text style={styles.modalHint}>
                    Audio · {safe.mimeType}
                  </Text>
                  {safe.displayUri ? (
                    <Text style={styles.modalHint}>Lecture dans le coffre.</Text>
                  ) : null}
                </View>
              ) : null}
              {safe.kind === 'file' ? (
                <View style={styles.fileBox}>
                  <FileText size={36} color={colors.text} strokeWidth={1.5} />
                  <Text style={styles.modalHint}>
                    {safe.format.toUpperCase()} · {safe.mimeType}
                  </Text>
                  {safe.limitationNoteFr ? (
                    <Text style={styles.warnText}>{safe.limitationNoteFr}</Text>
                  ) : null}
                </View>
              ) : null}
              {safe.limitationNoteFr && safe.kind !== 'file' ? (
                <Text style={styles.warnText}>{safe.limitationNoteFr}</Text>
              ) : null}
            </View>
          ) : null}
        </View>
      </Modal>
    </>
  );
}

/** Helper for list rendering — true when body is OXMEDIA. */
export function shouldRenderHermeticMedia(body: string): boolean {
  return isAnyMediaMessage(body);
}

const styles = StyleSheet.create({
  row: {
    // Padding (not margin/gap) so the full-width row owns vertical space between items.
    width: '100%',
    alignSelf: 'stretch',
    paddingVertical: space.sm,
    paddingHorizontal: space.lg,
  },
  rowOut: { alignItems: 'flex-end' },
  rowIn: { alignItems: 'flex-start' },
  revealWrap: {
    maxWidth: '82%',
  },
  bubble: {
    padding: space.sm,
    borderRadius: radius.md,
    gap: 6,
  },
  bubbleOut: { backgroundColor: colors.bubbleOut },
  bubbleIn: { backgroundColor: colors.bubbleIn },
  placeholder: {
    width: 220,
    height: 140,
    borderRadius: radius.sm,
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
  },
  placeholderInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  progressTrack: {
    position: 'absolute',
    left: 8,
    right: 8,
    bottom: 8,
    height: 3,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.12)',
    overflow: 'hidden',
  },
  progressTrackWide: {
    marginTop: space.md,
    width: 220,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.12)',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: colors.primary,
  },
  label: {
    color: colors.text,
    fontSize: typography.body,
    fontFamily: typography.fontFamily,
  },
  time: {
    alignSelf: 'flex-end',
    color: colors.textMuted,
    fontSize: 11,
    fontFamily: typography.fontFamily,
  },
  modalRoot: {
    flex: 1,
    backgroundColor: colors.overlay,
    justifyContent: 'center',
  },
  closeBtn: {
    position: 'absolute',
    top: 54,
    right: 20,
    zIndex: 2,
    padding: 8,
    backgroundColor: colors.surfaceElevated,
    borderRadius: 20,
  },
  center: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.lg,
  },
  fullMedia: {
    width: '100%',
    height: '70%',
  },
  modalHint: {
    marginTop: space.md,
    color: colors.textSecondary,
    fontFamily: typography.fontFamily,
    textAlign: 'center',
  },
  errorText: {
    color: colors.danger,
    fontFamily: typography.fontFamily,
    textAlign: 'center',
  },
  warnText: {
    marginTop: space.sm,
    color: colors.warning,
    fontSize: 12,
    fontFamily: typography.fontFamily,
    textAlign: 'center',
    paddingHorizontal: space.lg,
  },
  fileBox: {
    alignItems: 'center',
    gap: space.sm,
    padding: space.xl,
    backgroundColor: colors.modalSurface,
    borderRadius: radius.md,
  },
});
