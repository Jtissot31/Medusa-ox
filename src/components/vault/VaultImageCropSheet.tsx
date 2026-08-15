import * as ImageManipulator from 'expo-image-manipulator';
import { File as ExpoFile, Paths } from 'expo-file-system';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Crop, RotateCw, X } from '../icons/lucide';
import { colors, radius, space, typography } from '../../constants/theme';
import { base64ToBytes, wipeBytes } from '../../crypto/bytes';

export type VaultImageCropSheetProps = {
  visible: boolean;
  /** Decrypted image URI (data: or file:). */
  sourceUri: string | null;
  mimeType: string;
  onCancel: () => void;
  /** Called with JPEG/PNG bytes ready to re-seal into the vault. Caller wipes. */
  onSave: (bytes: Uint8Array, mimeType: string) => Promise<void>;
};

/**
 * Minimal crop/rotate editor for vault photos (ImageManipulator).
 * Rotate 90° + center square crop; save returns stripped-ready bytes.
 */
export function VaultImageCropSheet({
  visible,
  sourceUri,
  mimeType,
  onCancel,
  onSave,
}: VaultImageCropSheetProps) {
  const insets = useSafeAreaInsets();
  const [workingUri, setWorkingUri] = useState<string | null>(null);
  const [rotations, setRotations] = useState(0);
  const [cropSquare, setCropSquare] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) {
      setWorkingUri(null);
      setRotations(0);
      setCropSquare(false);
      setBusy(false);
      setError(null);
      return;
    }
    setWorkingUri(sourceUri);
    setRotations(0);
    setCropSquare(false);
    setError(null);
  }, [visible, sourceUri]);

  const applyPreview = useCallback(
    async (nextRotations: number, nextCrop: boolean) => {
      if (!sourceUri) {
        return;
      }
      setBusy(true);
      setError(null);
      try {
        const actions: ImageManipulator.Action[] = [];
        const turns = ((nextRotations % 4) + 4) % 4;
        for (let i = 0; i < turns; i++) {
          actions.push({ rotate: 90 });
        }
        if (nextCrop) {
          const size = await new Promise<{ w: number; h: number }>(
            (resolve, reject) => {
              Image.getSize(
                sourceUri,
                (w, h) => resolve({ w, h }),
                () => reject(new Error('Impossible de lire les dimensions.')),
              );
            },
          );
          // Approximate post-rotate dimensions for center crop.
          const w = turns % 2 === 1 ? size.h : size.w;
          const h = turns % 2 === 1 ? size.w : size.h;
          const side = Math.min(w, h);
          actions.push({
            crop: {
              originX: Math.max(0, (w - side) / 2),
              originY: Math.max(0, (h - side) / 2),
              width: side,
              height: side,
            },
          });
        }
        const png = mimeType.includes('png');
        const result = await ImageManipulator.manipulateAsync(
          sourceUri,
          actions,
          {
            compress: 0.92,
            format: png
              ? ImageManipulator.SaveFormat.PNG
              : ImageManipulator.SaveFormat.JPEG,
          },
        );
        setWorkingUri(result.uri);
      } catch (e) {
        setError(
          e instanceof Error
            ? e.message
            : 'Impossible d’appliquer la modification.',
        );
      } finally {
        setBusy(false);
      }
    },
    [mimeType, sourceUri],
  );

  const onRotate = useCallback(() => {
    const next = rotations + 1;
    setRotations(next);
    void applyPreview(next, cropSquare);
  }, [applyPreview, cropSquare, rotations]);

  const onToggleCrop = useCallback(() => {
    const next = !cropSquare;
    setCropSquare(next);
    void applyPreview(rotations, next);
  }, [applyPreview, cropSquare, rotations]);

  const onConfirmSave = useCallback(async () => {
    if (!sourceUri) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const actions: ImageManipulator.Action[] = [];
      const turns = ((rotations % 4) + 4) % 4;
      for (let i = 0; i < turns; i++) {
        actions.push({ rotate: 90 });
      }
      if (cropSquare) {
        const size = await new Promise<{ w: number; h: number }>(
          (resolve, reject) => {
            Image.getSize(
              sourceUri,
              (w, h) => resolve({ w, h }),
              () => reject(new Error('Impossible de lire les dimensions.')),
            );
          },
        );
        const w = turns % 2 === 1 ? size.h : size.w;
        const h = turns % 2 === 1 ? size.w : size.h;
        const side = Math.min(w, h);
        actions.push({
          crop: {
            originX: Math.max(0, (w - side) / 2),
            originY: Math.max(0, (h - side) / 2),
            width: side,
            height: side,
          },
        });
      }
      if (actions.length === 0) {
        onCancel();
        return;
      }
      const png = mimeType.includes('png');
      const outMime = png ? 'image/png' : 'image/jpeg';
      const result = await ImageManipulator.manipulateAsync(sourceUri, actions, {
        compress: 0.92,
        format: png
          ? ImageManipulator.SaveFormat.PNG
          : ImageManipulator.SaveFormat.JPEG,
        base64: true,
      });
      if (!result.base64) {
        throw new Error('Échec de l’export de l’image modifiée.');
      }
      const bytes = base64ToBytes(result.base64);
      try {
        await onSave(bytes, outMime);
      } finally {
        wipeBytes(bytes);
      }
      // Best-effort purge of manipulator temp on native.
      if (
        result.uri &&
        !result.uri.startsWith('blob:') &&
        !result.uri.startsWith('data:') &&
        Platform.OS !== 'web'
      ) {
        try {
          const out = new ExpoFile(result.uri);
          if (out.exists) {
            out.delete();
          }
        } catch {
          // ignore
        }
      }
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : 'Impossible d’enregistrer la modification.',
      );
    } finally {
      setBusy(false);
    }
  }, [cropSquare, mimeType, onCancel, onSave, rotations, sourceUri]);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={onCancel}
    >
      <View style={[styles.root, { paddingTop: Math.max(insets.top, space.sm) }]}>
        <View style={styles.header}>
          <Pressable
            onPress={onCancel}
            style={styles.headerBtn}
            accessibilityRole="button"
            accessibilityLabel="Annuler"
            disabled={busy}
          >
            <X size={22} color={colors.text} />
          </Pressable>
          <Text style={styles.title}>Modifier</Text>
          <Pressable
            onPress={() => {
              void onConfirmSave();
            }}
            style={styles.headerBtn}
            accessibilityRole="button"
            accessibilityLabel="Enregistrer"
            disabled={busy}
          >
            <Text style={styles.saveLabel}>OK</Text>
          </Pressable>
        </View>

        <View style={styles.preview}>
          {workingUri ? (
            <Image
              source={{ uri: workingUri }}
              style={styles.image}
              resizeMode="contain"
            />
          ) : (
            <ActivityIndicator color={colors.primary} />
          )}
          {busy ? (
            <View style={styles.busyOverlay}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : null}
        </View>

        {error ? <Text style={styles.error}>{error}</Text> : null}

        <View
          style={[
            styles.actions,
            { paddingBottom: Math.max(insets.bottom, space.sm) + space.md },
          ]}
        >
          <Pressable
            onPress={onRotate}
            disabled={busy || !sourceUri}
            style={styles.actionBtn}
            accessibilityRole="button"
            accessibilityLabel="Tourner de 90 degrés"
          >
            <RotateCw size={20} color={colors.text} />
            <Text style={styles.actionLabel}>Tourner 90°</Text>
          </Pressable>
          <Pressable
            onPress={onToggleCrop}
            disabled={busy || !sourceUri}
            style={[styles.actionBtn, cropSquare && styles.actionBtnOn]}
            accessibilityRole="button"
            accessibilityLabel="Recadrer au carré"
            accessibilityState={{ selected: cropSquare }}
          >
            <Crop size={20} color={cropSquare ? colors.primary : colors.text} />
            <Text
              style={[
                styles.actionLabel,
                cropSquare && styles.actionLabelOn,
              ]}
            >
              Carré
            </Text>
          </Pressable>
        </View>
        {/* Keep Paths imported for native cache parity with manipulator temps */}
        {Platform.OS !== 'web' && Paths ? null : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#000000',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.md,
    paddingBottom: space.sm,
  },
  headerBtn: {
    minWidth: 44,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    color: colors.text,
    fontSize: typography.body,
    fontFamily: typography.fontFamilySemi,
  },
  saveLabel: {
    color: colors.primary,
    fontSize: typography.body,
    fontFamily: typography.fontFamilySemi,
  },
  preview: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#000000',
  },
  image: {
    width: '100%',
    height: '100%',
  },
  busyOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  error: {
    color: colors.danger,
    fontSize: typography.meta,
    fontFamily: typography.fontFamily,
    textAlign: 'center',
    paddingHorizontal: space.lg,
    paddingBottom: space.sm,
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingTop: space.md,
  },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.sm,
    paddingHorizontal: space.lg,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  actionBtnOn: {
    backgroundColor: colors.primaryMuted,
    borderColor: 'rgba(34, 197, 94, 0.35)',
  },
  actionLabel: {
    color: colors.text,
    fontSize: typography.meta,
    fontFamily: typography.fontFamilyMedium,
  },
  actionLabelOn: {
    color: colors.primary,
  },
});
