import * as DocumentPicker from 'expo-document-picker';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import { File as ExpoFile, Paths } from 'expo-file-system';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  Camera,
  Check,
  FileText,
  FolderUp,
  Image as ImageIcon,
  Play,
  Send,
  Trash,
  Video,
  X,
} from '../components/icons/lucide';
import { floatingTabBarReservedHeight } from '../components/shell';
import { OxListRow, OxText } from '../components/ui';
import {
  getConversationRepository,
  resolveConversationTitle,
  type Conversation,
} from '../conversations';
import { useAndroidBackHandler } from '../hooks/useAndroidBackHandler';
import { loadIdentity, wipeIdentitySecrets } from '../crypto';
import { base64ToBytes, bytesToBase64 } from '../crypto/bytes';
import { colors, radius, space, typography } from '../constants/theme';
import {
  cachePreviewUri,
  getCachedPreviewUri,
  getMediaVault,
  sendVaultItemsToConversation,
  type MediaKind,
  type MediaVaultItem,
} from '../vault';

const GRID_GAP = 2;
const GRID_COLS = 3;
const FAB_SIZE = 58;
const FAB_GAP = 12;
/** Extra gap above floating pill so camera/import FABs clear it comfortably. */
const FAB_ABOVE_PILL = 40;

type FilterTab = 'all' | MediaKind;

const FILTERS: { id: FilterTab; label: string }[] = [
  { id: 'all', label: 'Tout' },
  { id: 'image', label: 'Photos' },
  { id: 'video', label: 'Vidéos' },
  { id: 'file', label: 'Fichiers' },
];

function guessKind(mime: string | undefined, type?: string | null): MediaKind {
  if (mime?.startsWith('video/') || type === 'video' || type === 'pairedVideo') {
    return 'video';
  }
  if (mime?.startsWith('image/') || type === 'image') {
    return 'image';
  }
  return 'file';
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} o`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} Ko`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

function showVaultError(message: string): void {
  const text = message.trim() || 'Impossible d’importer le média.';
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.alert(text);
    return;
  }
  Alert.alert('Erreur', text);
}

/** Lit les octets d’un asset picker — web (blob/File) + natif (expo-file-system). */
async function readPickerBytes(input: {
  uri: string;
  file?: Blob | null;
  base64?: string | null;
}): Promise<Uint8Array> {
  if (input.file && typeof input.file.arrayBuffer === 'function') {
    return new Uint8Array(await input.file.arrayBuffer());
  }

  if (input.base64) {
    const raw = input.base64.includes(',')
      ? input.base64.slice(input.base64.indexOf(',') + 1)
      : input.base64;
    return base64ToBytes(raw);
  }

  const uri = input.uri;
  if (
    Platform.OS === 'web' ||
    uri.startsWith('blob:') ||
    uri.startsWith('data:') ||
    uri.startsWith('http://') ||
    uri.startsWith('https://')
  ) {
    const res = await fetch(uri);
    if (!res.ok) {
      throw new Error('Impossible de lire le fichier sélectionné.');
    }
    return new Uint8Array(await res.arrayBuffer());
  }

  return await new ExpoFile(uri).bytes();
}

type MediaVaultScreenProps = {
  vaultBackend: 'sqlcipher' | 'memory';
  /** Extra scroll padding so content clears the floating tab bar. */
  contentBottomPad?: number;
  /** After send — open the chosen DM in the hub. */
  onOpenConversation?: (conversationId: string) => void;
};

const SELECTION_BAR_HEIGHT = 56;

export function MediaVaultScreen({
  vaultBackend: _vaultBackend,
  contentBottomPad,
  onOpenConversation,
}: MediaVaultScreenProps) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const cellSize = Math.floor((width - GRID_GAP * (GRID_COLS - 1)) / GRID_COLS);

  const tabBarBottom = floatingTabBarReservedHeight(insets.bottom);
  const fabBottom = tabBarBottom + FAB_ABOVE_PILL;
  const fabStackHeight = FAB_SIZE * 2 + FAB_GAP;
  const selectionBarBottom = tabBarBottom + space.sm;
  const scrollBottom = Math.max(
    contentBottomPad ?? 0,
    fabBottom + fabStackHeight + space.xl,
  );

  const [items, setItems] = useState<MediaVaultItem[]>([]);
  const [filter, setFilter] = useState<FilterTab>('all');
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [viewerItem, setViewerItem] = useState<MediaVaultItem | null>(null);
  const [viewerUri, setViewerUri] = useState<string | null>(null);
  const [viewerLoading, setViewerLoading] = useState(false);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [contactPickerOpen, setContactPickerOpen] = useState(false);
  const [contacts, setContacts] = useState<Conversation[]>([]);
  const [contactsLoading, setContactsLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [myFingerprint, setMyFingerprint] = useState<string | null>(null);

  const filtered = useMemo(() => {
    if (filter === 'all') {
      return items;
    }
    return items.filter((item) => item.kind === filter);
  }, [filter, items]);

  const refresh = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) {
      setLoading(true);
    }
    try {
      const list = await getMediaVault().listItems();
      setItems(list);
    } finally {
      if (!opts?.silent) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const id = await loadIdentity();
      if (cancelled) {
        if (id) wipeIdentitySecrets(id);
        return;
      }
      setMyFingerprint(id?.fingerprint ?? null);
      if (id) wipeIdentitySecrets(id);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const selectedCount = selectedIds.length;
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const exitSelection = useCallback(() => {
    setSelectionMode(false);
    setSelectedIds([]);
    setContactPickerOpen(false);
  }, []);

  useAndroidBackHandler(() => {
    if (contactPickerOpen) {
      setContactPickerOpen(false);
      return true;
    }
    if (selectionMode) {
      exitSelection();
      return true;
    }
    return false;
  }, selectionMode || contactPickerOpen);

  const enterSelection = useCallback((itemId: string) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setSelectionMode(true);
    setSelectedIds([itemId]);
  }, []);

  const toggleSelection = useCallback((itemId: string) => {
    setSelectedIds((prev) => {
      if (prev.includes(itemId)) {
        const next = prev.filter((id) => id !== itemId);
        if (next.length === 0) {
          setSelectionMode(false);
        }
        return next;
      }
      return [...prev, itemId];
    });
  }, []);

  const encryptBytes = useCallback(
    async (input: {
      kind: MediaKind;
      mimeType: string;
      filename: string | null;
      bytes: Uint8Array;
    }) => {
      return getMediaVault().addItem(input);
    },
    [],
  );

  const encryptPickerAssets = useCallback(
    async (assets: ImagePicker.ImagePickerAsset[]) => {
      setUploading(true);
      try {
        const added: MediaVaultItem[] = [];
        for (const asset of assets) {
          const mime =
            asset.mimeType ??
            (asset.type === 'video' ? 'video/mp4' : 'image/jpeg');
          const kind = guessKind(mime, asset.type);
          const bytes = await readPickerBytes({
            uri: asset.uri,
            file: asset.file ?? null,
            base64: asset.base64 ?? null,
          });
          if (bytes.byteLength === 0) {
            throw new Error('Fichier vide ou illisible.');
          }
          const filename = asset.fileName ?? asset.uri.split('/').pop() ?? null;
          added.push(await encryptBytes({ kind, mimeType: mime, filename, bytes }));
        }
        setItems((prev) => {
          const ids = new Set(prev.map((item) => item.id));
          const merged = [...added.filter((item) => !ids.has(item.id)), ...prev];
          return merged.sort((a, b) => b.createdAt - a.createdAt);
        });
        await refresh({ silent: true });
      } catch (e) {
        showVaultError(
          e instanceof Error ? e.message : 'Impossible d’importer le média.',
        );
      } finally {
        setUploading(false);
      }
    },
    [encryptBytes, refresh],
  );

  const importFromFiles = useCallback(async () => {
    if (uploading) {
      return;
    }
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: '*/*',
        multiple: true,
        copyToCacheDirectory: true,
        base64: false,
      });

      if (result.canceled || result.assets.length === 0) {
        return;
      }

      setUploading(true);
      try {
        const added: MediaVaultItem[] = [];
        for (const asset of result.assets) {
          const mime = asset.mimeType ?? 'application/octet-stream';
          const kind = guessKind(mime);
          const bytes = await readPickerBytes({
            uri: asset.uri,
            file: asset.file ?? null,
            base64: asset.base64 ?? null,
          });
          if (bytes.byteLength === 0) {
            throw new Error('Fichier vide ou illisible.');
          }
          added.push(
            await encryptBytes({
              kind,
              mimeType: mime,
              filename: asset.name ?? null,
              bytes,
            }),
          );
        }
        setItems((prev) => {
          const ids = new Set(prev.map((item) => item.id));
          const merged = [...added.filter((item) => !ids.has(item.id)), ...prev];
          return merged.sort((a, b) => b.createdAt - a.createdAt);
        });
        await refresh({ silent: true });
      } finally {
        setUploading(false);
      }
    } catch (e) {
      showVaultError(
        e instanceof Error ? e.message : 'Impossible d’importer le fichier.',
      );
    }
  }, [encryptBytes, refresh, uploading]);

  const openCamera = useCallback(
    async (kind: 'image' | 'video') => {
      if (uploading) {
        return;
      }
      try {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted) {
          Alert.alert(
            'Accès refusé',
            'Autorisez l’accès à la caméra pour capturer un média.',
          );
          return;
        }

        const result = await ImagePicker.launchCameraAsync({
          mediaTypes: kind === 'video' ? ['videos'] : ['images'],
          quality: 1,
          videoMaxDuration: kind === 'video' ? 120 : undefined,
          base64: Platform.OS === 'web',
        });

        if (result.canceled || result.assets.length === 0) {
          return;
        }

        await encryptPickerAssets(result.assets);
      } catch (e) {
        showVaultError(
          e instanceof Error ? e.message : 'Impossible de capturer le média.',
        );
      }
    },
    [encryptPickerAssets, uploading],
  );

  const onCameraPress = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    void openCamera('image');
  }, [openCamera]);

  const onCameraLongPress = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
    Alert.alert('Caméra', 'Que souhaitez-vous capturer ?', [
      { text: 'Annuler', style: 'cancel' },
      { text: 'Photo', onPress: () => void openCamera('image') },
      { text: 'Vidéo', onPress: () => void openCamera('video') },
    ]);
  }, [openCamera]);

  const onImportPress = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    void importFromFiles();
  }, [importFromFiles]);

  const closeViewer = useCallback(() => {
    setViewerItem(null);
    setViewerUri(null);
    setViewerLoading(false);
  }, []);

  const confirmDelete = useCallback(
    (item: MediaVaultItem) => {
      Alert.alert(
        'Supprimer du coffre',
        'Ce média chiffré sera effacé localement. Continuer ?',
        [
          { text: 'Annuler', style: 'cancel' },
          {
            text: 'Supprimer',
            style: 'destructive',
            onPress: () => {
              void (async () => {
                await getMediaVault().deleteItem(item.id);
                if (viewerItem?.id === item.id) {
                  closeViewer();
                }
                await refresh({ silent: true });
              })();
            },
          },
        ],
      );
    },
    [closeViewer, refresh, viewerItem],
  );

  const confirmDeleteSelected = useCallback(() => {
    if (selectedIds.length === 0) {
      return;
    }
    const n = selectedIds.length;
    Alert.alert(
      'Supprimer du coffre',
      n === 1
        ? 'Ce média chiffré sera effacé localement. Continuer ?'
        : `${n} médias chiffrés seront effacés localement. Continuer ?`,
      [
        { text: 'Annuler', style: 'cancel' },
        {
          text: 'Supprimer',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              const vault = getMediaVault();
              for (const id of selectedIds) {
                await vault.deleteItem(id);
                if (viewerItem?.id === id) {
                  closeViewer();
                }
              }
              exitSelection();
              await refresh({ silent: true });
            })();
          },
        },
      ],
    );
  }, [closeViewer, exitSelection, refresh, selectedIds, viewerItem]);

  const openContactPicker = useCallback(() => {
    if (selectedIds.length === 0 || sending) {
      return;
    }
    setContactPickerOpen(true);
    setContactsLoading(true);
    void (async () => {
      try {
        const list = await getConversationRepository().listConversations();
        const ready = list.filter((c) =>
          c.members.some((m) => m.fingerprint !== myFingerprint),
        );
        setContacts(ready);
      } catch {
        setContacts([]);
        showVaultError('Impossible de charger les contacts.');
      } finally {
        setContactsLoading(false);
      }
    })();
  }, [myFingerprint, selectedIds.length, sending]);

  const sendSelectedToConversation = useCallback(
    async (conversation: Conversation) => {
      if (selectedIds.length === 0 || sending) {
        return;
      }
      setSending(true);
      try {
        const identity = await loadIdentity();
        if (!identity) {
          showVaultError('Identité indisponible. Déverrouillez le coffre.');
          return;
        }
        try {
          await sendVaultItemsToConversation(
            identity,
            conversation.id,
            selectedIds,
          );
          setContactPickerOpen(false);
          exitSelection();
          onOpenConversation?.(conversation.id);
        } finally {
          wipeIdentitySecrets(identity);
        }
      } catch (e) {
        showVaultError(
          e instanceof Error ? e.message : 'Impossible d’envoyer le média.',
        );
      } finally {
        setSending(false);
      }
    },
    [exitSelection, onOpenConversation, selectedIds, sending],
  );

  const openViewer = useCallback(
    async (item: MediaVaultItem) => {
      setViewerItem(item);
      if (item.kind === 'file') {
        setViewerUri(null);
        setViewerLoading(false);
        return;
      }
      setViewerLoading(true);
      setViewerUri(null);
      try {
        const uri = await resolveViewerUri(item);
        setViewerUri(uri);
      } catch {
        showVaultError('Impossible de déchiffrer ce média.');
        setViewerItem(null);
      } finally {
        setViewerLoading(false);
      }
    },
    [],
  );

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Text style={styles.brand}>Coffre médias</Text>
        <View style={styles.segmentTrack}>
          {FILTERS.map((tab) => {
            const active = filter === tab.id;
            return (
              <Pressable
                key={tab.id}
                onPress={() => setFilter(tab.id)}
                style={[styles.segmentItem, active && styles.segmentItemActive]}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityLabel={tab.label}
              >
                <Text
                  style={[styles.segmentLabel, active && styles.segmentLabelActive]}
                >
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={(item) => item.id}
          numColumns={GRID_COLS}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[
            styles.gridContent,
            {
              paddingBottom: selectionMode
                ? selectionBarBottom + SELECTION_BAR_HEIGHT + space.xl
                : scrollBottom,
            },
            filtered.length === 0 && styles.gridEmptyGrow,
          ]}
          columnWrapperStyle={styles.gridRow}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Text style={styles.emptyText}>Aucun média</Text>
            </View>
          }
          renderItem={({ item, index }) => {
            const selected = selectedSet.has(item.id);
            return (
              <MediaGridCell
                item={item}
                size={cellSize}
                selected={selected}
                selectionMode={selectionMode}
                style={{
                  marginRight: index % GRID_COLS === GRID_COLS - 1 ? 0 : GRID_GAP,
                  marginBottom: GRID_GAP,
                }}
                onPress={() => {
                  if (selectionMode) {
                    toggleSelection(item.id);
                    return;
                  }
                  void openViewer(item);
                }}
                onLongPress={() => {
                  if (selectionMode) {
                    toggleSelection(item.id);
                    return;
                  }
                  enterSelection(item.id);
                }}
              />
            );
          }}
        />
      )}

      {!selectionMode ? (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Importer un fichier"
            onPress={onImportPress}
            style={({ pressed }) => [
              styles.fab,
              styles.fabSecondary,
              { bottom: fabBottom + FAB_SIZE + FAB_GAP },
              pressed && styles.fabPressed,
            ]}
          >
            <FolderUp size={26} strokeWidth={2.25} color={colors.text} />
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Ouvrir la caméra"
            onPress={onCameraPress}
            onLongPress={onCameraLongPress}
            delayLongPress={350}
            style={({ pressed }) => [
              styles.fab,
              styles.fabPrimary,
              { bottom: fabBottom },
              pressed && styles.fabPressed,
            ]}
          >
            <Camera size={26} strokeWidth={2.25} color={colors.bgPrimary} />
          </Pressable>
        </>
      ) : (
        <View
          style={[
            styles.selectionBar,
            { bottom: selectionBarBottom, paddingBottom: space.sm },
          ]}
        >
          <Pressable
            onPress={exitSelection}
            style={styles.selectionBarBtn}
            accessibilityRole="button"
            accessibilityLabel="Annuler"
          >
            <X size={22} color={colors.text} />
            <Text style={styles.selectionBarBtnLabel}>Annuler</Text>
          </Pressable>

          <Text style={styles.selectionCount} numberOfLines={1}>
            {selectedCount === 1
              ? '1 sélectionné'
              : `${selectedCount} sélectionnés`}
          </Text>

          <View style={styles.selectionActions}>
            <Pressable
              onPress={confirmDeleteSelected}
              disabled={selectedCount === 0 || sending}
              style={styles.selectionBarBtn}
              accessibilityRole="button"
              accessibilityLabel="Supprimer"
            >
              <Trash size={22} color={colors.danger} />
              <Text style={[styles.selectionBarBtnLabel, styles.selectionDanger]}>
                Supprimer
              </Text>
            </Pressable>
            <Pressable
              onPress={openContactPicker}
              disabled={selectedCount === 0 || sending}
              style={styles.selectionBarBtn}
              accessibilityRole="button"
              accessibilityLabel="Envoyer"
            >
              <Send size={22} color={colors.primary} />
              <Text style={[styles.selectionBarBtnLabel, styles.selectionPrimary]}>
                Envoyer
              </Text>
            </Pressable>
          </View>
        </View>
      )}

      {uploading ? (
        <View style={styles.uploadOverlay}>
          <ActivityIndicator color={colors.primary} size="large" />
          <Text style={styles.uploadText}>Chiffrement…</Text>
        </View>
      ) : null}

      <Modal
        visible={contactPickerOpen}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!sending) {
            setContactPickerOpen(false);
          }
        }}
      >
        <View style={styles.pickerOverlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            disabled={sending}
            onPress={() => setContactPickerOpen(false)}
          />
          <View
            style={[
              styles.pickerSheet,
              { paddingBottom: Math.max(insets.bottom, space.sm) + space.lg },
            ]}
          >
            <View style={styles.pickerHandle} />
            <OxText variant="title">Envoyer à un contact</OxText>
            <OxText variant="caption" style={styles.pickerHint}>
              Choisissez une discussion — les médias restent chiffrés de bout en
              bout.
            </OxText>
            {contactsLoading || sending ? (
              <View style={styles.pickerLoading}>
                <ActivityIndicator color={colors.primary} />
                <Text style={styles.pickerLoadingText}>
                  {sending ? 'Envoi chiffré…' : 'Chargement…'}
                </Text>
              </View>
            ) : contacts.length === 0 ? (
              <Text style={styles.pickerEmpty}>
                Aucune discussion disponible. Créez un contact depuis Chat.
              </Text>
            ) : (
              <FlatList
                data={contacts}
                keyExtractor={(c) => c.id}
                style={styles.pickerList}
                contentContainerStyle={styles.pickerListContent}
                renderItem={({ item: conversation }) => (
                  <OxListRow
                    title={resolveConversationTitle(
                      conversation,
                      myFingerprint ?? '',
                    )}
                    meta={
                      conversation.kind === 'dm' ? 'Discussion 1-on-1' : 'Groupe'
                    }
                    onPress={() => {
                      void sendSelectedToConversation(conversation);
                    }}
                  />
                )}
              />
            )}
            {!sending ? (
              <Pressable
                onPress={() => setContactPickerOpen(false)}
                style={styles.pickerCancel}
                accessibilityRole="button"
                accessibilityLabel="Annuler"
              >
                <Text style={styles.pickerCancelLabel}>Annuler</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </Modal>

      <Modal visible={viewerItem != null} animationType="fade" onRequestClose={closeViewer}>
        <View style={[styles.viewer, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
          <View style={styles.viewerBar}>
            <Pressable onPress={closeViewer} style={styles.viewerBtn} accessibilityLabel="Fermer">
              <X size={24} color={colors.text} />
            </Pressable>
            <Text style={styles.viewerTitle} numberOfLines={1}>
              {viewerItem?.filename ?? 'Média chiffré'}
            </Text>
            {viewerItem ? (
              <Pressable
                onPress={() => confirmDelete(viewerItem)}
                style={styles.viewerBtn}
                accessibilityLabel="Supprimer"
              >
                <Trash size={22} color={colors.danger} />
              </Pressable>
            ) : (
              <View style={styles.viewerBtn} />
            )}
          </View>

          {viewerLoading ? (
            <View style={styles.center}>
              <ActivityIndicator color={colors.primary} size="large" />
              <Text style={styles.decryptHint}>Déchiffrement en mémoire…</Text>
            </View>
          ) : viewerItem ? (
            <MediaViewerContent item={viewerItem} uri={viewerUri} />
          ) : null}
        </View>
      </Modal>
    </View>
  );
}

type MediaGridCellProps = {
  item: MediaVaultItem;
  size: number;
  style?: object;
  selected?: boolean;
  selectionMode?: boolean;
  onPress: () => void;
  onLongPress: () => void;
};

function MediaGridCell({
  item,
  size,
  style,
  selected = false,
  selectionMode = false,
  onPress,
  onLongPress,
}: MediaGridCellProps) {
  const [thumbUri, setThumbUri] = useState<string | null>(
    getCachedPreviewUri(item.id) ?? null,
  );
  const [loading, setLoading] = useState(item.kind === 'image' && !thumbUri);

  useEffect(() => {
    if (item.kind !== 'image' || thumbUri) {
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const vault = getMediaVault();
        const decrypted = await vault.decryptItem(item.id);
        if (!decrypted || cancelled) {
          return;
        }
        const uri = bytesToDataUri(decrypted.item.mimeType, decrypted.bytes);
        cachePreviewUri(item.id, uri);
        if (!cancelled) {
          setThumbUri(uri);
        }
      } catch {
        // Silencieux — vignette indisponible.
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [item.id, item.kind, thumbUri]);

  const a11y =
    item.kind === 'video'
      ? 'Vidéo chiffrée'
      : item.kind === 'file'
        ? 'Fichier chiffré'
        : 'Photo chiffrée';

  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={280}
      style={[
        styles.cell,
        { width: size, height: size },
        selected && styles.cellSelected,
        style,
      ]}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      accessibilityState={{ selected: selectionMode ? selected : undefined }}
    >
      {item.kind === 'image' && thumbUri ? (
        <Image source={{ uri: thumbUri }} style={styles.cellImage} resizeMode="cover" />
      ) : (
        <View style={styles.cellPlaceholder}>
          {item.kind === 'video' ? (
            <Video size={28} color={colors.textMuted} strokeWidth={1.5} />
          ) : item.kind === 'file' ? (
            <View style={styles.fileThumb}>
              <FileText size={26} color={colors.textMuted} strokeWidth={1.5} />
              {item.filename ? (
                <Text style={styles.fileThumbName} numberOfLines={2}>
                  {item.filename}
                </Text>
              ) : null}
            </View>
          ) : loading ? (
            <ActivityIndicator color={colors.textMuted} size="small" />
          ) : (
            <ImageIcon size={28} color={colors.textMuted} strokeWidth={1.5} />
          )}
        </View>
      )}
      {item.kind === 'video' ? (
        <View style={styles.playBadge}>
          <Play size={12} color={colors.text} fill={colors.text} />
        </View>
      ) : null}
      {selectionMode ? (
        <View style={[styles.checkBadge, selected && styles.checkBadgeOn]}>
          {selected ? (
            <Check size={14} strokeWidth={3} color={colors.bgPrimary} />
          ) : null}
        </View>
      ) : null}
      {selected ? <View style={styles.cellSelectedOverlay} pointerEvents="none" /> : null}
    </Pressable>
  );
}

type MediaViewerContentProps = {
  item: MediaVaultItem;
  uri: string | null;
};

function MediaViewerContent({ item, uri }: MediaViewerContentProps) {
  if (item.kind === 'file') {
    return (
      <View style={styles.fileViewer}>
        <View style={styles.fileViewerIcon}>
          <FileText size={40} color={colors.textSecondary} strokeWidth={1.5} />
        </View>
        <Text style={styles.fileViewerName}>{item.filename ?? 'Fichier chiffré'}</Text>
        <Text style={styles.fileViewerMeta}>{item.mimeType}</Text>
        <Text style={styles.fileViewerMeta}>{formatBytes(item.sizeBytes)}</Text>
        <Text style={styles.fileViewerHint}>
          Stocké chiffré localement — aucun aperçu intégré.
        </Text>
      </View>
    );
  }
  if (!uri) {
    return null;
  }
  if (item.kind === 'video') {
    return <VaultVideoPlayer uri={uri} />;
  }
  return <Image source={{ uri }} style={styles.viewerImage} resizeMode="contain" />;
}

function VaultVideoPlayer({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, (p) => {
    p.loop = false;
  });

  return (
    <VideoView
      player={player}
      style={styles.viewerImage}
      contentFit="contain"
      nativeControls
    />
  );
}

async function resolveViewerUri(item: MediaVaultItem): Promise<string> {
  const cached = getCachedPreviewUri(item.id);
  if (cached && item.kind === 'image') {
    return cached;
  }

  const decrypted = await getMediaVault().decryptItem(item.id);
  if (!decrypted) {
    throw new Error('Introuvable');
  }

  if (item.kind === 'image') {
    const uri = bytesToDataUri(decrypted.item.mimeType, decrypted.bytes);
    cachePreviewUri(item.id, uri);
    return uri;
  }

  if (Platform.OS === 'web') {
    const copy = new Uint8Array(decrypted.bytes);
    const blob = new Blob([copy], {
      type: decrypted.item.mimeType,
    });
    const uri = URL.createObjectURL(blob);
    cachePreviewUri(item.id, uri);
    return uri;
  }

  const ext = extensionForMime(decrypted.item.mimeType, item.filename);
  const cacheFile = new ExpoFile(Paths.cache, `vault-${item.id}.${ext}`);
  if (cacheFile.exists) {
    cacheFile.delete();
  }
  cacheFile.create();
  cacheFile.write(decrypted.bytes);
  cachePreviewUri(item.id, cacheFile.uri);
  return cacheFile.uri;
}

function bytesToDataUri(mime: string, bytes: Uint8Array): string {
  return `data:${mime};base64,${bytesToBase64(bytes)}`;
}

function extensionForMime(mime: string, filename: string | null): string {
  const fromName = filename?.split('.').pop();
  if (fromName && fromName.length <= 8 && fromName !== filename) {
    return fromName.toLowerCase();
  }
  if (mime.includes('quicktime')) {
    return 'mov';
  }
  if (mime.includes('webm')) {
    return 'webm';
  }
  if (mime.includes('pdf')) {
    return 'pdf';
  }
  if (mime.startsWith('image/')) {
    return mime.split('/')[1] ?? 'jpg';
  }
  if (mime.startsWith('video/')) {
    return 'mp4';
  }
  return 'bin';
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bgPrimary,
  },
  header: {
    paddingHorizontal: space.lg,
    paddingBottom: space.md,
    gap: space.xl,
  },
  brand: {
    color: colors.text,
    fontSize: typography.screenTitle,
    fontFamily: typography.fontFamilyHeavy,
    letterSpacing: -0.4,
  },
  segmentTrack: {
    flexDirection: 'row',
    backgroundColor: colors.scopeTrack,
    borderRadius: radius.pill,
    padding: 3,
    gap: 2,
  },
  segmentItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    borderRadius: radius.pill,
  },
  segmentItemActive: {
    backgroundColor: colors.scopeActive,
  },
  segmentLabel: {
    color: colors.textMuted,
    fontSize: typography.meta,
    fontFamily: typography.fontFamilyMedium,
  },
  segmentLabelActive: {
    color: colors.text,
    fontFamily: typography.fontFamilySemi,
  },
  gridContent: {
    flexGrow: 1,
  },
  gridEmptyGrow: {
    flexGrow: 1,
  },
  gridRow: {
    gap: 0,
  },
  empty: {
    flex: 1,
    minHeight: 280,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyText: {
    color: colors.textMuted,
    fontSize: typography.body,
    fontFamily: typography.fontFamily,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.md,
  },
  decryptHint: {
    color: colors.textMuted,
    fontSize: typography.meta,
    fontFamily: typography.fontFamily,
    textAlign: 'center',
  },
  cell: {
    borderRadius: 3,
    overflow: 'hidden',
    backgroundColor: colors.bgElevated,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  cellSelected: {
    borderColor: colors.primary,
  },
  cellSelectedOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(34, 197, 94, 0.18)',
  },
  cellImage: {
    width: '100%',
    height: '100%',
  },
  cellPlaceholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bgElevated,
    padding: space.xs,
  },
  fileThumb: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 4,
  },
  fileThumbName: {
    color: colors.textMuted,
    fontSize: 9,
    fontFamily: typography.fontFamily,
    textAlign: 'center',
  },
  playBadge: {
    position: 'absolute',
    bottom: 4,
    right: 4,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkBadge: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: colors.text,
    backgroundColor: 'rgba(0,0,0,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkBadgeOn: {
    borderColor: colors.primary,
    backgroundColor: colors.primary,
  },
  selectionBar: {
    position: 'absolute',
    left: space.md,
    right: space.md,
    minHeight: SELECTION_BAR_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingTop: space.sm,
    borderRadius: radius.lg,
    backgroundColor: colors.modalSurface,
    borderWidth: 1,
    borderColor: colors.border,
    zIndex: 25,
    elevation: 6,
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
  },
  selectionBarBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    minWidth: 56,
  },
  selectionBarBtnLabel: {
    color: colors.textSecondary,
    fontSize: 10,
    fontFamily: typography.fontFamilyMedium,
  },
  selectionDanger: {
    color: colors.danger,
  },
  selectionPrimary: {
    color: colors.primary,
  },
  selectionCount: {
    flex: 1,
    textAlign: 'center',
    color: colors.text,
    fontSize: typography.meta,
    fontFamily: typography.fontFamilySemi,
  },
  selectionActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  pickerOverlay: {
    flex: 1,
    backgroundColor: colors.overlay,
    justifyContent: 'flex-end',
  },
  pickerSheet: {
    backgroundColor: colors.bgModal,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: space.xl,
    paddingTop: space.md,
    gap: space.md,
    maxHeight: '72%',
  },
  pickerHandle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.border,
    marginBottom: space.sm,
  },
  pickerHint: {
    lineHeight: 20,
    color: colors.textSecondary,
  },
  pickerLoading: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.md,
    paddingVertical: space.xxl,
  },
  pickerLoadingText: {
    color: colors.textMuted,
    fontSize: typography.meta,
    fontFamily: typography.fontFamily,
  },
  pickerEmpty: {
    color: colors.textMuted,
    fontSize: typography.body,
    fontFamily: typography.fontFamily,
    textAlign: 'center',
    paddingVertical: space.xxl,
  },
  pickerList: {
    flexGrow: 0,
  },
  pickerListContent: {
    gap: space.sm,
    paddingBottom: space.sm,
  },
  pickerCancel: {
    alignItems: 'center',
    paddingVertical: space.md,
  },
  pickerCancelLabel: {
    color: colors.textSecondary,
    fontSize: typography.body,
    fontFamily: typography.fontFamilyMedium,
  },
  fab: {
    position: 'absolute',
    right: space.lg,
    width: FAB_SIZE,
    height: FAB_SIZE,
    borderRadius: FAB_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    zIndex: 20,
  },
  fabPrimary: {
    backgroundColor: colors.primary,
  },
  fabSecondary: {
    backgroundColor: colors.surfaceElevated,
    borderWidth: 1,
    borderColor: colors.border,
  },
  fabPressed: {
    opacity: 0.9,
  },
  uploadOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: colors.overlay,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.md,
    zIndex: 30,
  },
  uploadText: {
    color: colors.text,
    fontSize: typography.meta,
    fontFamily: typography.fontFamilyMedium,
  },
  viewer: {
    flex: 1,
    backgroundColor: colors.bgPrimary,
  },
  viewerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    gap: space.sm,
  },
  viewerBtn: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewerTitle: {
    flex: 1,
    color: colors.text,
    fontSize: typography.meta,
    fontFamily: typography.fontFamilyMedium,
    textAlign: 'center',
  },
  viewerImage: {
    flex: 1,
    width: '100%',
  },
  fileViewer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.xl,
    gap: space.sm,
  },
  fileViewerIcon: {
    width: 72,
    height: 72,
    borderRadius: radius.lg,
    backgroundColor: colors.bgElevated,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: space.sm,
  },
  fileViewerName: {
    color: colors.text,
    fontSize: typography.body,
    fontFamily: typography.fontFamilySemi,
    textAlign: 'center',
  },
  fileViewerMeta: {
    color: colors.textMuted,
    fontSize: typography.meta,
    fontFamily: typography.fontFamily,
    textAlign: 'center',
  },
  fileViewerHint: {
    marginTop: space.md,
    color: colors.textMuted,
    fontSize: typography.meta,
    fontFamily: typography.fontFamily,
    textAlign: 'center',
  },
});
