import {
  AudioModule,
  RecordingPresets,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import { File as ExpoFile } from 'expo-file-system';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Mic, X } from '../icons/lucide';
import { colors, radius, space, typography } from '../../constants/theme';
import { secureWipePath } from '../../vault/sanitize/secureWipe';

export type VaultVoiceRecordSheetProps = {
  visible: boolean;
  busy?: boolean;
  onClose: () => void;
  /** Raw recording bytes + mime — caller seals into vault and wipes. */
  onRecorded: (bytes: Uint8Array, mimeType: string) => Promise<void>;
};

/**
 * Dark sheet to capture a voice note into the media vault (expo-audio).
 */
export function VaultVoiceRecordSheet({
  visible,
  busy = false,
  onClose,
  onRecorded,
}: VaultVoiceRecordSheetProps) {
  const insets = useSafeAreaInsets();
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recorderState = useAudioRecorderState(recorder, 200);
  const [error, setError] = useState<string | null>(null);
  const [sealing, setSealing] = useState(false);

  useEffect(() => {
    if (!visible) {
      setError(null);
      setSealing(false);
      if (recorderState.isRecording) {
        void recorder.stop().catch(() => undefined);
      }
    }
  }, [visible, recorder, recorderState.isRecording]);

  const startRecording = useCallback(async () => {
    setError(null);
    try {
      const perm = await AudioModule.requestRecordingPermissionsAsync();
      if (!perm.granted) {
        setError(
          Platform.OS === 'web'
            ? 'Micro refusé ou indisponible dans ce navigateur. Autorisez le micro ou importez un fichier audio.'
            : 'Autorisez l’accès au microphone pour enregistrer.',
        );
        return;
      }
      await setAudioModeAsync({
        playsInSilentMode: true,
        allowsRecording: true,
      });
      await recorder.prepareToRecordAsync();
      recorder.record();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : Platform.OS === 'web'
            ? 'Enregistrement audio limité ou indisponible dans ce navigateur.'
            : 'Impossible de démarrer l’enregistrement.',
      );
    }
  }, [recorder]);

  const stopAndSeal = useCallback(async () => {
    setError(null);
    setSealing(true);
    try {
      await recorder.stop();
      const uri = recorder.uri;
      if (!uri) {
        throw new Error('Aucun fichier audio produit.');
      }
      let bytes: Uint8Array;
      if (
        Platform.OS === 'web' ||
        uri.startsWith('blob:') ||
        uri.startsWith('data:')
      ) {
        const res = await fetch(uri);
        if (!res.ok) {
          throw new Error('Impossible de lire l’enregistrement.');
        }
        bytes = new Uint8Array(await res.arrayBuffer());
      } else {
        bytes = await new ExpoFile(uri).bytes();
        await secureWipePath(uri);
      }
      if (bytes.byteLength === 0) {
        throw new Error('Enregistrement vide.');
      }
      await onRecorded(bytes, 'audio/mp4');
      onClose();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : 'Impossible d’enregistrer la note vocale.',
      );
    } finally {
      setSealing(false);
    }
  }, [onClose, onRecorded, recorder]);

  const working = busy || sealing || recorderState.isRecording;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={() => {
        if (!working || recorderState.isRecording) {
          if (recorderState.isRecording) {
            void recorder.stop().catch(() => undefined);
          }
          if (!sealing && !busy) {
            onClose();
          }
        }
      }}
    >
      <View style={styles.overlay}>
        <Pressable
          style={StyleSheet.absoluteFill}
          disabled={sealing || busy}
          onPress={() => {
            if (!recorderState.isRecording && !sealing && !busy) {
              onClose();
            }
          }}
        />
        <View
          style={[
            styles.sheet,
            { paddingBottom: Math.max(insets.bottom, space.sm) + space.lg },
          ]}
        >
          <View style={styles.handle} />
          <View style={styles.headerRow}>
            <Text style={styles.title}>Note vocale</Text>
            <Pressable
              onPress={onClose}
              disabled={sealing || busy}
              accessibilityRole="button"
              accessibilityLabel="Fermer"
              hitSlop={8}
            >
              <X size={22} color={colors.textMuted} />
            </Pressable>
          </View>
          <Text style={styles.hint}>
            Enregistrement local chiffré dans le coffre — rien n’est envoyé au
            serveur.
          </Text>

          <View style={styles.pulseWrap}>
            <View
              style={[
                styles.pulse,
                recorderState.isRecording && styles.pulseLive,
              ]}
            >
              <Mic
                size={28}
                color={
                  recorderState.isRecording ? colors.danger : colors.text
                }
              />
            </View>
            <Text style={styles.status}>
              {sealing || busy
                ? 'Chiffrement…'
                : recorderState.isRecording
                  ? 'Enregistrement…'
                  : 'Prêt'}
            </Text>
          </View>

          {error ? <Text style={styles.error}>{error}</Text> : null}

          <View style={styles.actions}>
            {recorderState.isRecording ? (
              <Pressable
                onPress={() => {
                  void stopAndSeal();
                }}
                style={[styles.primaryBtn, styles.stopBtn]}
                accessibilityRole="button"
                accessibilityLabel="Arrêter et enregistrer"
                disabled={sealing}
              >
                {sealing ? (
                  <ActivityIndicator color={colors.text} />
                ) : (
                  <Text style={styles.primaryLabel}>Arrêter et chiffrer</Text>
                )}
              </Pressable>
            ) : (
              <Pressable
                onPress={() => {
                  void startRecording();
                }}
                style={styles.primaryBtn}
                accessibilityRole="button"
                accessibilityLabel="Démarrer l’enregistrement"
                disabled={busy || sealing}
              >
                <Text style={styles.primaryLabel}>Enregistrer</Text>
              </Pressable>
            )}
            <Pressable
              onPress={onClose}
              disabled={sealing || busy}
              style={styles.cancelBtn}
              accessibilityRole="button"
              accessibilityLabel="Annuler"
            >
              <Text style={styles.cancelLabel}>Annuler</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: colors.overlay,
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.bgModal,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: space.xl,
    paddingTop: space.md,
    gap: space.md,
  },
  handle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.border,
    marginBottom: space.xs,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    color: colors.text,
    fontSize: typography.title,
    fontFamily: typography.fontFamilySemi,
  },
  hint: {
    color: colors.textSecondary,
    fontSize: typography.meta,
    fontFamily: typography.fontFamily,
    lineHeight: 18,
  },
  pulseWrap: {
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.lg,
  },
  pulse: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  pulseLive: {
    backgroundColor: colors.dangerMuted,
    borderColor: 'rgba(248, 113, 113, 0.45)',
  },
  status: {
    color: colors.textMuted,
    fontSize: typography.meta,
    fontFamily: typography.fontFamilyMedium,
  },
  error: {
    color: colors.danger,
    fontSize: typography.meta,
    fontFamily: typography.fontFamily,
    textAlign: 'center',
  },
  actions: {
    gap: space.sm,
  },
  primaryBtn: {
    minHeight: 48,
    borderRadius: radius.button,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.lg,
  },
  stopBtn: {
    backgroundColor: colors.danger,
  },
  primaryLabel: {
    color: colors.bgPrimary,
    fontSize: typography.body,
    fontFamily: typography.fontFamilySemi,
  },
  cancelBtn: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelLabel: {
    color: colors.textMuted,
    fontSize: typography.body,
    fontFamily: typography.fontFamilyMedium,
  },
});
