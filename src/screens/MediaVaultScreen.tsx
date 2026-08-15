import * as DocumentPicker from 'expo-document-picker';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import { File as ExpoFile, Paths } from 'expo-file-system';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  FileText,
  Folder,
  FolderPlus,
  FolderUp,
  Image as ImageIcon,
  Mic,
  Play,
  RefreshCw,
  Send,
  Trash,
  Video,
  X,
} from '../components/icons/lucide';
import { LiquidGlassToolbar } from '../components/vault/LiquidGlassToolbar';
import { VaultCropEditor, type VaultCropEditorHandle } from '../components/vault/VaultCropEditor';
import { VaultMetadataAnalyserOverlay } from '../components/vault/VaultMetadataAnalyserOverlay';
import { VaultVoiceRecordSheet } from '../components/vault/VaultVoiceRecordSheet';
import { floatingTabBarReservedHeight } from '../components/shell';
import { OxListRow, OxText } from '../components/ui';
import {
  getConversationRepository,
  resolveConversationTitle,
  type Conversation,
} from '../conversations';
import { useAndroidBackHandler } from '../hooks/useAndroidBackHandler';
import { loadIdentity, wipeIdentitySecrets } from '../crypto';
import { base64ToBytes, bytesToBase64, wipeBytes } from '../crypto/bytes';
import { colors, radius, space, typography } from '../constants/theme';
import { confirmAction } from '../utils/confirmAction';
import {
  cachePreviewUri,
  getCachedPreviewUri,
  getMediaVault,
  importMediaToVault,
  sendVaultItemsToConversation,
  type MediaKind,
  type MediaVaultItem,
  type MetadataFlag,
  type VaultFolder,
} from '../vault';
import { METADATA_FLAG_LABELS_FR } from '../services/media/metadataStripper';

const GRID_GAP = 2;
const GRID_COLS = 3;
const FAB_SIZE = 58;
const FAB_GAP = 12;
/** Extra gap above floating pill so camera/import FABs clear it comfortably. */
const FAB_ABOVE_PILL = 40;
/** Horizontal swipe distance (px) to change album item in the fullscreen viewer. */
const VIEWER_SWIPE_THRESHOLD_PX = 64;
/** Left/right hit strips for video — keeps the scrubber free of swipe gestures. */
const VIEWER_VIDEO_SWIPE_EDGE_PX = 56;

type FilterTab = 'all' | MediaKind;

type FileBrowserEntry =
  | { key: string; type: 'folder'; folder: VaultFolder }
  | { key: string; type: 'file'; item: MediaVaultItem };

const FILTERS: { id: FilterTab; label: string }[] = [
  { id: 'all', label: 'Tout' },
  { id: 'image', label: 'Photos' },
  { id: 'video', label: 'Vidéos' },
  { id: 'audio', label: 'Audio' },
  { id: 'file', label: 'Fichiers' },
];

function guessKind(mime: string | undefined, type?: string | null): MediaKind {
  if (mime?.startsWith('video/') || type === 'video' || type === 'pairedVideo') {
    return 'video';
  }
  if (mime?.startsWith('audio/') || type === 'audio') {
    return 'audio';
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

function residueLabelsFr(flags: MetadataFlag[]): string[] {
  return flags.map((f) => METADATA_FLAG_LABELS_FR[f] ?? f);
}

function mediaKindLabelFr(kind: MediaKind): string {
  switch (kind) {
    case 'image':
      return 'Photo';
    case 'video':
      return 'Vidéo';
    case 'audio':
      return 'Audio';
    default:
      return 'Fichier';
  }
}

function formatCreatedAtFr(createdAt: number): string {
  try {
    return new Date(createdAt).toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return '';
  }
}

function formatScannedAtFr(scannedAt: number | null | undefined): string | null {
  if (scannedAt == null || scannedAt <= 0) {
    return null;
  }
  try {
    return new Date(scannedAt).toLocaleString('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return null;
  }
}

function metadataSummaryLabel(residueTotal: number, itemsWithResidue: number): string {
  if (residueTotal === 0) {
    return 'Métadonnées : Propre';
  }
  const itemPart =
    itemsWithResidue === 1
      ? '1 média concerné'
      : `${itemsWithResidue} médias concernés`;
  return `Métadonnées résiduelles : ${residueTotal} · ${itemPart}`;
}

type MetadataStatusPillProps = {
  residueCount: number;
  onPress?: () => void;
};

/** Compact clean / residue status pill (Money coPilot dark + green/amber). */
function MetadataStatusPill({ residueCount, onPress }: MetadataStatusPillProps) {
  const clean = residueCount === 0;
  const label = clean
    ? 'Propre'
    : residueCount === 1
      ? '1 résidu'
      : `${residueCount} résidus`;
  const a11y = clean
    ? onPress
      ? 'Métadonnées : Propre. Appuyer pour voir le détail.'
      : 'Métadonnées : Propre'
    : `Métadonnées résiduelles : ${residueCount}`;

  const pill = (
    <View
      style={[
        styles.metaStatusPill,
        clean ? styles.metaStatusPillClean : styles.metaStatusPillWarn,
      ]}
    >
      {clean ? <Check size={11} color={colors.success} strokeWidth={3} /> : null}
      <Text
        style={[
          styles.metaStatusPillText,
          clean ? styles.metaStatusPillTextClean : styles.metaStatusPillTextWarn,
        ]}
      >
        {label}
      </Text>
    </View>
  );

  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={a11y}
        hitSlop={8}
      >
        {pill}
      </Pressable>
    );
  }

  return (
    <View accessibilityRole="text" accessibilityLabel={a11y}>
      {pill}
    </View>
  );
}

function itemDisplayName(item: MediaVaultItem): string {
  return item.filename?.trim() || `Média · ${mediaKindLabelFr(item.kind)}`;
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
  const selectionBarBottom = tabBarBottom + space.sm;

  const [items, setItems] = useState<MediaVaultItem[]>([]);
  const [folders, setFolders] = useState<VaultFolder[]>([]);
  const [filter, setFilter] = useState<FilterTab>('all');
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [createFolderName, setCreateFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  /** Audio tab: mic + import. Fichiers: create folder + import + mic + camera. Other: import + mic + camera. */
  const fabCount = filter === 'audio' ? 2 : filter === 'file' ? 4 : 3;
  const fabStackHeight = FAB_SIZE * fabCount + FAB_GAP * Math.max(0, fabCount - 1);
  const scrollBottom = Math.max(
    contentBottomPad ?? 0,
    fabBottom + fabStackHeight + space.xl,
  );
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [viewerItem, setViewerItem] = useState<MediaVaultItem | null>(null);
  const [viewerUri, setViewerUri] = useState<string | null>(null);
  const [viewerLoading, setViewerLoading] = useState(false);
  const [viewerChromeVisible, setViewerChromeVisible] = useState(true);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [contactPickerOpen, setContactPickerOpen] = useState(false);
  const [contacts, setContacts] = useState<Conversation[]>([]);
  const [contactsLoading, setContactsLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [myFingerprint, setMyFingerprint] = useState<string | null>(null);
  const [metadataModalOpen, setMetadataModalOpen] = useState(false);
  const [analyserOpen, setAnalyserOpen] = useState(false);
  const [rescanningMetadata, setRescanningMetadata] = useState(false);
  const [cameraChooserOpen, setCameraChooserOpen] = useState(false);
  const [voiceRecordOpen, setVoiceRecordOpen] = useState(false);
  const [cropSheetOpen, setCropSheetOpen] = useState(false);
  const [cropBusy, setCropBusy] = useState(false);
  const [cropError, setCropError] = useState<string | null>(null);
  const cropEditorRef = useRef<VaultCropEditorHandle | null>(null);
  const [viewerToast, setViewerToast] = useState<string | null>(null);
  const [viewerCleaning, setViewerCleaning] = useState(false);
  const [viewerSharing, setViewerSharing] = useState(false);
  const viewerRequestIdRef = useRef(0);
  const viewerToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const foldersById = useMemo(() => {
    const map = new Map<string, VaultFolder>();
    for (const folder of folders) {
      map.set(folder.id, folder);
    }
    return map;
  }, [folders]);

  const currentFolder = currentFolderId
    ? (foldersById.get(currentFolderId) ?? null)
    : null;

  const folderBreadcrumb = useMemo(() => {
    const crumbs: VaultFolder[] = [];
    let cursor = currentFolderId;
    const guard = new Set<string>();
    while (cursor && !guard.has(cursor)) {
      guard.add(cursor);
      const folder = foldersById.get(cursor);
      if (!folder) {
        break;
      }
      crumbs.unshift(folder);
      cursor = folder.parentId;
    }
    return crumbs;
  }, [currentFolderId, foldersById]);

  const filtered = useMemo(() => {
    if (filter === 'all') {
      return items;
    }
    if (filter === 'file') {
      return items.filter((item) => item.kind === 'file');
    }
    return items.filter((item) => item.kind === filter);
  }, [filter, items]);

  const fileBrowserEntries = useMemo((): FileBrowserEntry[] => {
    if (filter !== 'file') {
      return [];
    }
    const entries: FileBrowserEntry[] = [];
    const childFolders = folders
      .filter((f) => f.parentId === currentFolderId)
      .sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }));
    for (const folder of childFolders) {
      entries.push({ key: `folder:${folder.id}`, type: 'folder', folder });
    }
    const filesHere = items
      .filter(
        (item) =>
          item.kind === 'file' && (item.folderId ?? null) === currentFolderId,
      )
      .sort((a, b) =>
        (a.filename ?? a.id).localeCompare(b.filename ?? b.id, 'fr', {
          sensitivity: 'base',
        }),
      );
    for (const item of filesHere) {
      entries.push({ key: `file:${item.id}`, type: 'file', item });
    }
    return entries;
  }, [filter, currentFolderId, folders, items]);

  const filesInCurrentFolderCount = useMemo(
    () =>
      items.filter(
        (item) =>
          item.kind === 'file' && (item.folderId ?? null) === currentFolderId,
      ).length,
    [items, currentFolderId],
  );

  const childFoldersInCurrentCount = useMemo(
    () => folders.filter((f) => f.parentId === currentFolderId).length,
    [folders, currentFolderId],
  );

  const fileBrowserEmpty =
    filter === 'file' &&
    filesInCurrentFolderCount === 0 &&
    childFoldersInCurrentCount === 0;

  const residueTotal = useMemo(
    () => items.reduce((sum, item) => sum + (item.metadataResidueCount ?? 0), 0),
    [items],
  );
  const itemsWithResidue = useMemo(
    () => items.filter((item) => (item.metadataResidueCount ?? 0) > 0).length,
    [items],
  );
  const residueItems = useMemo(
    () => items.filter((item) => (item.metadataResidueCount ?? 0) > 0),
    [items],
  );
  const listedResidueItems = useMemo(
    () => residueItems.filter((item) => item.id !== viewerItem?.id),
    [residueItems, viewerItem?.id],
  );
  const vaultMetadataClean = residueItems.length === 0;

  const refresh = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) {
      setLoading(true);
    }
    try {
      const vault = getMediaVault();
      const [list, folderList] = await Promise.all([
        vault.listItems(),
        vault.listFolders(),
      ]);
      setItems(list);
      setFolders(folderList);
      setCurrentFolderId((prev) => {
        if (prev == null) {
          return null;
        }
        return folderList.some((f) => f.id === prev) ? prev : null;
      });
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

  const closeMetadataModal = useCallback(() => {
    if (!rescanningMetadata) {
      setMetadataModalOpen(false);
    }
  }, [rescanningMetadata]);

  const rescanAllMetadata = useCallback(async () => {
    if (items.length === 0 || rescanningMetadata) {
      return;
    }
    setRescanningMetadata(true);
    try {
      const vault = getMediaVault();
      const next: MediaVaultItem[] = [];
      for (const item of items) {
        try {
          const rescanned = await vault.rescanItemMetadata(item.id);
          next.push(rescanned ?? item);
        } catch {
          next.push(item);
        }
      }
      setItems(next);
      setViewerItem((current) => {
        if (!current) {
          return current;
        }
        return next.find((row) => row.id === current.id) ?? current;
      });
    } finally {
      setRescanningMetadata(false);
    }
  }, [items, rescanningMetadata]);

  const selectedCount = selectedIds.length;
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const exitSelection = useCallback(() => {
    setSelectionMode(false);
    setSelectedIds([]);
    setContactPickerOpen(false);
  }, []);

  useAndroidBackHandler(() => {
    if (createFolderOpen) {
      setCreateFolderOpen(false);
      setCreateFolderName('');
      return true;
    }
    if (cropSheetOpen) {
      setCropSheetOpen(false);
      setCropError(null);
      return true;
    }
    if (analyserOpen) {
      setAnalyserOpen(false);
      return true;
    }
    if (voiceRecordOpen) {
      setVoiceRecordOpen(false);
      return true;
    }
    if (cameraChooserOpen) {
      setCameraChooserOpen(false);
      return true;
    }
    if (metadataModalOpen) {
      closeMetadataModal();
      return true;
    }
    if (contactPickerOpen) {
      setContactPickerOpen(false);
      return true;
    }
    if (selectionMode) {
      exitSelection();
      return true;
    }
    if (filter === 'file' && currentFolderId) {
      setCurrentFolderId(currentFolder?.parentId ?? null);
      return true;
    }
    return false;
  }, selectionMode || contactPickerOpen || metadataModalOpen || analyserOpen || cameraChooserOpen || voiceRecordOpen || cropSheetOpen || createFolderOpen || (filter === 'file' && !!currentFolderId));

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

  /** Strip métadonnées → chiffrement at-rest (pipeline coffre via VaultImportDispatcher). */
  const sealIntoVault = useCallback(
    async (input: {
      kind: MediaKind;
      mimeType: string;
      filename: string | null;
      bytes: Uint8Array;
      sourceUris?: string[];
      folderId?: string | null;
    }) => {
      const { item } = await importMediaToVault(input);
      return item;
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
          const folderId =
            filter === 'file' || kind === 'file' ? currentFolderId : null;
          added.push(
            await sealIntoVault({
              kind,
              mimeType: mime,
              filename,
              bytes,
              sourceUris: asset.uri ? [asset.uri] : undefined,
              folderId,
            }),
          );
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
    [sealIntoVault, refresh, filter, currentFolderId],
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
          const folderId =
            filter === 'file' || kind === 'file' ? currentFolderId : null;
          added.push(
            await sealIntoVault({
              kind,
              mimeType: mime,
              filename: asset.name ?? null,
              bytes,
              sourceUris: asset.uri ? [asset.uri] : undefined,
              folderId,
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
  }, [sealIntoVault, refresh, uploading, filter, currentFolderId]);

  const openCamera = useCallback(
    async (kind: 'image' | 'video') => {
      if (uploading) {
        return;
      }
      if (kind === 'video' && Platform.OS === 'web') {
        showVaultError(
          'L’enregistrement vidéo n’est pas disponible dans le navigateur. Importez un fichier vidéo.',
        );
        return;
      }
      try {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted) {
          showVaultError(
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

  const showViewerToast = useCallback((message: string) => {
    if (viewerToastTimerRef.current) {
      clearTimeout(viewerToastTimerRef.current);
    }
    setViewerToast(message);
    viewerToastTimerRef.current = setTimeout(() => {
      setViewerToast(null);
      viewerToastTimerRef.current = null;
    }, 3200);
  }, []);

  useEffect(() => {
    return () => {
      if (viewerToastTimerRef.current) {
        clearTimeout(viewerToastTimerRef.current);
      }
    };
  }, []);

  const onCameraPress = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setCameraChooserOpen(true);
  }, []);

  const onImportPress = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    void importFromFiles();
  }, [importFromFiles]);

  const onVoicePress = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setVoiceRecordOpen(true);
  }, []);

  const openCreateFolder = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setCreateFolderName('');
    setCreateFolderOpen(true);
  }, []);

  const closeCreateFolder = useCallback(() => {
    if (creatingFolder) {
      return;
    }
    setCreateFolderOpen(false);
    setCreateFolderName('');
  }, [creatingFolder]);

  const submitCreateFolder = useCallback(async () => {
    const name = createFolderName.trim();
    if (!name || creatingFolder) {
      return;
    }
    setCreatingFolder(true);
    try {
      const folder = await getMediaVault().createFolder(name, currentFolderId);
      setFolders((prev) =>
        [...prev, folder].sort((a, b) =>
          a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }),
        ),
      );
      setCreateFolderOpen(false);
      setCreateFolderName('');
    } catch (e) {
      showVaultError(
        e instanceof Error ? e.message : 'Impossible de créer le dossier.',
      );
    } finally {
      setCreatingFolder(false);
    }
  }, [createFolderName, creatingFolder, currentFolderId]);

  const navigateToFolder = useCallback((folderId: string | null) => {
    setCurrentFolderId(folderId);
    if (selectionMode) {
      exitSelection();
    }
  }, [exitSelection, selectionMode]);

  const closeViewer = useCallback(() => {
    viewerRequestIdRef.current += 1;
    setViewerItem(null);
    setViewerUri(null);
    setViewerLoading(false);
    setViewerChromeVisible(true);
    setCropSheetOpen(false);
    setCropBusy(false);
    setCropError(null);
    setAnalyserOpen(false);
  }, []);

  const onAnalyserScanned = useCallback((item: MediaVaultItem) => {
    setViewerItem(item);
    setItems((prev) => prev.map((row) => (row.id === item.id ? item : row)));
  }, []);

  const toggleViewerChrome = useCallback(() => {
    setViewerChromeVisible((visible) => !visible);
  }, []);

  const confirmDelete = useCallback(
    (item: MediaVaultItem) => {
      confirmAction(
        'Supprimer du coffre',
        'Ce média chiffré sera effacé localement. Continuer ?',
        { confirmLabel: 'Supprimer', destructive: true },
        () => {
          void (async () => {
            await getMediaVault().deleteItem(item.id);
            if (viewerItem?.id === item.id) {
              closeViewer();
            }
            await refresh({ silent: true });
          })();
        },
      );
    },
    [closeViewer, refresh, viewerItem],
  );

  const recleanViewerItem = useCallback(async () => {
    if (!viewerItem || viewerCleaning) {
      return;
    }
    if ((viewerItem.metadataResidueCount ?? 0) === 0) {
      showViewerToast('Métadonnées : déjà propre.');
      return;
    }
    setViewerCleaning(true);
    try {
      const decrypted = await getMediaVault().decryptItem(viewerItem.id);
      if (!decrypted) {
        throw new Error('Média introuvable.');
      }
      const result = await getMediaVault().replaceItem(viewerItem.id, {
        kind: decrypted.item.kind,
        mimeType: decrypted.item.mimeType,
        filename: decrypted.item.filename,
        bytes: decrypted.bytes,
      });
      if (!result) {
        throw new Error('Impossible de nettoyer ce média.');
      }
      setViewerItem(result.item);
      setItems((prev) =>
        prev.map((row) => (row.id === result.item.id ? result.item : row)),
      );
      if (result.item.kind !== 'file') {
        const uri = await resolveViewerUri(result.item);
        setViewerUri(uri);
      }
      showViewerToast(
        (result.item.metadataResidueCount ?? 0) === 0
          ? 'Métadonnées nettoyées.'
          : 'Nettoyage refusé — résidus forensiques détectés.',
      );
    } catch (e) {
      showVaultError(
        e instanceof Error ? e.message : 'Impossible de nettoyer le média.',
      );
    } finally {
      setViewerCleaning(false);
    }
  }, [showViewerToast, viewerCleaning, viewerItem]);

  const shareViewerItem = useCallback(async () => {
    if (!viewerItem || viewerSharing) {
      return;
    }
    if (Platform.OS === 'web') {
      showViewerToast(
        'Partage de fichiers locaux indisponible sur le web (Web Share limité / HTTPS).',
      );
      return;
    }
    // Lazy require: top-level import crashes when the native binary
    // was built before expo-sharing was added (dev client / prebuild).
    let Sharing: typeof import('expo-sharing') | null = null;
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      Sharing = require('expo-sharing') as typeof import('expo-sharing');
    } catch {
      showViewerToast(
        'Partage indisponible — reconstruisez l’app (expo run:android)',
      );
      return;
    }
    setViewerSharing(true);
    let temp: ExpoFile | null = null;
    try {
      const available = await Sharing.isAvailableAsync();
      if (!available) {
        showViewerToast('Partage indisponible sur cet appareil.');
        return;
      }
      const decrypted = await getMediaVault().decryptItem(viewerItem.id);
      if (!decrypted) {
        throw new Error('Média introuvable.');
      }
      try {
        const ext = extensionForMime(
          decrypted.item.mimeType,
          decrypted.item.filename,
        );
        temp = new ExpoFile(
          Paths.cache,
          `vault-share-${viewerItem.id}.${ext}`,
        );
        if (temp.exists) {
          temp.delete();
        }
        temp.create();
        temp.write(decrypted.bytes);
      } finally {
        wipeBytes(decrypted.bytes);
      }
      await Sharing.shareAsync(temp.uri, {
        mimeType: viewerItem.mimeType,
        dialogTitle: 'Partager le média du coffre',
      });
    } catch (e) {
      const message =
        e instanceof Error ? e.message : 'Impossible de partager le média.';
      if (/ExpoSharing|native module/i.test(message)) {
        showViewerToast(
          'Partage indisponible — reconstruisez l’app (expo run:android)',
        );
      } else {
        showVaultError(message);
      }
    } finally {
      if (temp) {
        try {
          if (temp.exists) {
            temp.delete();
          }
        } catch {
          // wipe temp
        }
      }
      setViewerSharing(false);
    }
  }, [showViewerToast, viewerItem, viewerSharing]);

  const onModifierPress = useCallback(() => {
    if (!viewerItem) {
      return;
    }
    if (viewerItem.kind !== 'image') {
      showViewerToast(
        viewerItem.kind === 'video' || viewerItem.kind === 'audio'
          ? 'Modification : bientôt pour ce type de média.'
          : 'Modification indisponible pour les fichiers.',
      );
      return;
    }
    if (!viewerUri) {
      showViewerToast('Image pas encore prête.');
      return;
    }
    setCropError(null);
    setCropBusy(false);
    setViewerChromeVisible(true);
    setCropSheetOpen(true);
  }, [showViewerToast, viewerItem, viewerUri]);

  const saveCroppedImage = useCallback(
    async (bytes: Uint8Array, mimeType: string) => {
      if (!viewerItem) {
        wipeBytes(bytes);
        return;
      }
      const copy = bytes.slice();
      wipeBytes(bytes);
      const result = await getMediaVault().replaceItem(viewerItem.id, {
        kind: 'image',
        mimeType,
        filename: viewerItem.filename,
        bytes: copy,
      });
      if (!result) {
        throw new Error('Impossible d’enregistrer l’image modifiée.');
      }
      setViewerItem(result.item);
      setItems((prev) =>
        prev.map((row) => (row.id === result.item.id ? result.item : row)),
      );
      const uri = await resolveViewerUri(result.item);
      setViewerUri(uri);
      setCropSheetOpen(false);
      setCropError(null);
      showViewerToast('Image mise à jour dans le coffre.');
    },
    [showViewerToast, viewerItem],
  );

  const sealVoiceRecording = useCallback(
    async (bytes: Uint8Array, mimeType: string) => {
      await sealIntoVault({
        kind: 'audio',
        mimeType,
        filename: null,
        bytes,
        folderId: filter === 'file' ? currentFolderId : null,
      });
      await refresh({ silent: true });
      showViewerToast('Note vocale chiffrée dans le coffre.');
    },
    [refresh, sealIntoVault, showViewerToast, filter, currentFolderId],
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
      const requestId = ++viewerRequestIdRef.current;
      let current = item;
      // Re-scan in RAM only when scan meta is missing (legacy rows).
      if (
        (item.kind === 'image' ||
          item.kind === 'video' ||
          item.kind === 'audio') &&
        item.scannedAt == null
      ) {
        try {
          const rescanned = await getMediaVault().rescanItemMetadata(item.id);
          if (viewerRequestIdRef.current !== requestId) {
            return;
          }
          if (rescanned) {
            current = rescanned;
            setItems((prev) =>
              prev.map((row) => (row.id === rescanned.id ? rescanned : row)),
            );
          }
        } catch {
          // Keep stored scan meta if re-scan fails.
        }
      }
      if (viewerRequestIdRef.current !== requestId) {
        return;
      }
      setViewerItem(current);
      setViewerChromeVisible(true);
      if (current.kind === 'file') {
        setViewerUri(null);
        setViewerLoading(false);
        return;
      }
      setViewerLoading(true);
      setViewerUri(null);
      try {
        const uri = await resolveViewerUri(current);
        if (viewerRequestIdRef.current !== requestId) {
          return;
        }
        setViewerUri(uri);
      } catch {
        if (viewerRequestIdRef.current !== requestId) {
          return;
        }
        showVaultError('Impossible de déchiffrer ce média.');
        setViewerItem(null);
      } finally {
        if (viewerRequestIdRef.current === requestId) {
          setViewerLoading(false);
        }
      }
    },
    [],
  );

  const navigateViewer = useCallback(
    (delta: -1 | 1) => {
      if (!viewerItem) {
        return;
      }
      const index = filtered.findIndex((row) => row.id === viewerItem.id);
      if (index < 0) {
        return;
      }
      const next = filtered[index + delta];
      if (!next) {
        return;
      }
      void openViewer(next);
    },
    [filtered, openViewer, viewerItem],
  );

  const onViewerSwipeNext = useCallback(() => {
    navigateViewer(1);
  }, [navigateViewer]);

  const onViewerSwipePrev = useCallback(() => {
    navigateViewer(-1);
  }, [navigateViewer]);

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <View style={styles.headerTitleBlock}>
          <Text style={styles.brand}>Coffre médias</Text>
          {!loading && items.length > 0 ? (
            <View style={styles.metaHeaderStatusRow}>
              <MetadataStatusPill
                residueCount={residueTotal}
                onPress={() => setMetadataModalOpen(true)}
              />
              {residueTotal > 0 ? (
                <Text
                  style={styles.metaHeaderStatusHint}
                  accessibilityRole="text"
                  accessibilityLabel={metadataSummaryLabel(
                    residueTotal,
                    itemsWithResidue,
                  )}
                >
                  {itemsWithResidue === 1
                    ? '1 média concerné'
                    : `${itemsWithResidue} médias concernés`}
                </Text>
              ) : null}
            </View>
          ) : null}
          <View style={styles.stripRow}>
            <View style={styles.stripLabelBlock}>
              <Text style={styles.stripLabel}>Supprimer métadonnées</Text>
              <Text style={styles.stripHint} accessibilityRole="text">
                Strip EXIF / GPS à l’import (toujours actif)
              </Text>
              <Pressable
                onPress={() => setMetadataModalOpen(true)}
                style={styles.metaViewLink}
                accessibilityRole="button"
                accessibilityLabel="Voir les métadonnées"
              >
                <Eye size={14} color={colors.primary} />
                <Text style={styles.metaViewLinkText}>Voir les métadonnées</Text>
              </Pressable>
            </View>
          </View>
        </View>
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
        {filter === 'file' ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.fileBreadcrumbRow}
            style={styles.fileBreadcrumbScroll}
          >
            <Pressable
              onPress={() => navigateToFolder(null)}
              accessibilityRole="button"
              accessibilityLabel="Racine des fichiers"
              style={styles.fileBreadcrumbChip}
            >
              <Text
                style={[
                  styles.fileBreadcrumbText,
                  currentFolderId == null && styles.fileBreadcrumbTextActive,
                ]}
              >
                /
              </Text>
            </Pressable>
            {folderBreadcrumb.map((crumb, index) => (
              <View key={crumb.id} style={styles.fileBreadcrumbSeg}>
                <Text style={styles.fileBreadcrumbSep}>/</Text>
                <Pressable
                  onPress={() => navigateToFolder(crumb.id)}
                  accessibilityRole="button"
                  accessibilityLabel={crumb.name}
                  style={styles.fileBreadcrumbChip}
                >
                  <Text
                    style={[
                      styles.fileBreadcrumbText,
                      index === folderBreadcrumb.length - 1 &&
                        styles.fileBreadcrumbTextActive,
                    ]}
                    numberOfLines={1}
                  >
                    {crumb.name}
                  </Text>
                </Pressable>
              </View>
            ))}
          </ScrollView>
        ) : null}
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : filter === 'file' ? (
        <FlatList
          key="files-list"
          data={fileBrowserEntries}
          keyExtractor={(entry) => entry.key}
          numColumns={1}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[
            styles.fileListContent,
            {
              paddingBottom: selectionMode
                ? selectionBarBottom + SELECTION_BAR_HEIGHT + space.xl
                : scrollBottom,
            },
            fileBrowserEmpty && styles.gridEmptyGrow,
          ]}
          ItemSeparatorComponent={() => <View style={styles.fileRowSep} />}
          ListHeaderComponent={
            currentFolderId ? (
              <Pressable
                onPress={() => navigateToFolder(currentFolder?.parentId ?? null)}
                style={({ pressed }) => [
                  styles.fileRow,
                  pressed && styles.fileRowPressed,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Dossier parent"
              >
                <View style={styles.fileRowIcon}>
                  <ChevronLeft size={20} color={colors.textMuted} />
                </View>
                <View style={styles.fileRowBody}>
                  <Text style={styles.fileRowName} numberOfLines={1}>
                    ..
                  </Text>
                  <Text style={styles.fileRowMeta}>Dossier parent</Text>
                </View>
              </Pressable>
            ) : null
          }
          ListEmptyComponent={
            <View style={styles.empty}>
              <Text style={styles.emptyText}>Ce dossier est vide</Text>
              <Pressable
                onPress={openCreateFolder}
                style={({ pressed }) => [
                  styles.emptyFolderCta,
                  pressed && styles.fabPressed,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Créer un dossier"
              >
                <FolderPlus size={18} color={colors.primary} strokeWidth={2.25} />
                <Text style={styles.emptyFolderCtaText}>Créer un dossier</Text>
              </Pressable>
            </View>
          }
          renderItem={({ item: entry }) => {
            if (entry.type === 'folder') {
              return (
                <Pressable
                  onPress={() => navigateToFolder(entry.folder.id)}
                  style={({ pressed }) => [
                    styles.fileRow,
                    pressed && styles.fileRowPressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={`Dossier ${entry.folder.name}`}
                >
                  <View style={styles.fileRowIcon}>
                    <Folder size={20} color={colors.textSecondary} strokeWidth={1.75} />
                  </View>
                  <View style={styles.fileRowBody}>
                    <Text style={styles.fileRowName} numberOfLines={1}>
                      {entry.folder.name}
                    </Text>
                    <Text style={styles.fileRowMeta}>
                      {formatCreatedAtFr(entry.folder.createdAt)}
                    </Text>
                  </View>
                  <ChevronRight size={18} color={colors.textMuted} />
                </Pressable>
              );
            }
            const item = entry.item;
            const selected = selectedSet.has(item.id);
            const metaParts = [
              formatBytes(item.sizeBytes),
              formatCreatedAtFr(item.createdAt),
            ].filter(Boolean);
            return (
              <Pressable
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
                delayLongPress={280}
                style={({ pressed }) => [
                  styles.fileRow,
                  selected && styles.fileRowSelected,
                  pressed && styles.fileRowPressed,
                ]}
                accessibilityRole="button"
                accessibilityLabel={item.filename ?? 'Fichier chiffré'}
                accessibilityState={{
                  selected: selectionMode ? selected : undefined,
                }}
              >
                <View style={styles.fileRowIcon}>
                  <FileText size={20} color={colors.textMuted} strokeWidth={1.75} />
                </View>
                <View style={styles.fileRowBody}>
                  <Text style={styles.fileRowName} numberOfLines={1}>
                    {item.filename ?? 'fichier'}
                  </Text>
                  <Text style={styles.fileRowMeta} numberOfLines={1}>
                    {metaParts.join(' · ')}
                  </Text>
                </View>
                {selectionMode ? (
                  <View style={[styles.fileRowCheck, selected && styles.checkBadgeOn]}>
                    {selected ? (
                      <Check size={12} strokeWidth={3} color={colors.bgPrimary} />
                    ) : null}
                  </View>
                ) : null}
              </Pressable>
            );
          }}
        />
      ) : (
        <FlatList
          key="media-grid"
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
              <Text style={styles.emptyText}>
                {filter === 'audio'
                  ? 'Aucun audio — utilisez le micro vert pour enregistrer'
                  : 'Aucun média'}
              </Text>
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
        filter === 'audio' ? (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Importer un fichier audio"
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
              accessibilityLabel="Enregistrer une note vocale"
              onPress={onVoicePress}
              style={({ pressed }) => [
                styles.fab,
                styles.fabPrimary,
                { bottom: fabBottom },
                pressed && styles.fabPressed,
              ]}
            >
              <Mic size={26} strokeWidth={2.25} color={colors.bgPrimary} />
            </Pressable>
          </>
        ) : filter === 'file' ? (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Créer un dossier"
              onPress={openCreateFolder}
              style={({ pressed }) => [
                styles.fab,
                styles.fabSecondary,
                { bottom: fabBottom + (FAB_SIZE + FAB_GAP) * 3 },
                pressed && styles.fabPressed,
              ]}
            >
              <FolderPlus size={26} strokeWidth={2.25} color={colors.text} />
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Importer un fichier"
              onPress={onImportPress}
              style={({ pressed }) => [
                styles.fab,
                styles.fabSecondary,
                { bottom: fabBottom + (FAB_SIZE + FAB_GAP) * 2 },
                pressed && styles.fabPressed,
              ]}
            >
              <FolderUp size={26} strokeWidth={2.25} color={colors.text} />
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Enregistrer une note vocale"
              onPress={onVoicePress}
              style={({ pressed }) => [
                styles.fab,
                styles.fabSecondary,
                { bottom: fabBottom + FAB_SIZE + FAB_GAP },
                pressed && styles.fabPressed,
              ]}
            >
              <Mic size={26} strokeWidth={2.25} color={colors.text} />
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Ouvrir la caméra"
              onPress={onCameraPress}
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
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Importer un fichier"
              onPress={onImportPress}
              style={({ pressed }) => [
                styles.fab,
                styles.fabSecondary,
                { bottom: fabBottom + (FAB_SIZE + FAB_GAP) * 2 },
                pressed && styles.fabPressed,
              ]}
            >
              <FolderUp size={26} strokeWidth={2.25} color={colors.text} />
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Enregistrer une note vocale"
              onPress={onVoicePress}
              style={({ pressed }) => [
                styles.fab,
                styles.fabSecondary,
                { bottom: fabBottom + FAB_SIZE + FAB_GAP },
                pressed && styles.fabPressed,
              ]}
            >
              <Mic size={26} strokeWidth={2.25} color={colors.text} />
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Ouvrir la caméra"
              onPress={onCameraPress}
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
        )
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
        visible={createFolderOpen}
        transparent
        animationType="fade"
        onRequestClose={closeCreateFolder}
      >
        <View style={styles.pickerOverlay}>
          <Pressable style={StyleSheet.absoluteFill} onPress={closeCreateFolder} />
          <View
            style={[
              styles.createFolderSheet,
              { paddingBottom: Math.max(insets.bottom, space.sm) + space.lg },
            ]}
          >
            <View style={styles.pickerHandle} />
            <OxText variant="title">Créer un dossier</OxText>
            <OxText variant="caption" style={styles.pickerHint}>
              {currentFolder
                ? `Dans « ${currentFolder.name} »`
                : 'À la racine de Fichiers'}
            </OxText>
            <TextInput
              value={createFolderName}
              onChangeText={setCreateFolderName}
              placeholder="Nom du dossier"
              placeholderTextColor={colors.textMuted}
              autoFocus
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={120}
              editable={!creatingFolder}
              onSubmitEditing={() => {
                void submitCreateFolder();
              }}
              style={styles.createFolderInput}
              accessibilityLabel="Nom du dossier"
            />
            <View style={styles.createFolderActions}>
              <Pressable
                onPress={closeCreateFolder}
                disabled={creatingFolder}
                style={styles.createFolderCancel}
                accessibilityRole="button"
                accessibilityLabel="Annuler"
              >
                <Text style={styles.createFolderCancelText}>Annuler</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  void submitCreateFolder();
                }}
                disabled={creatingFolder || !createFolderName.trim()}
                style={({ pressed }) => [
                  styles.createFolderSubmit,
                  (!createFolderName.trim() || creatingFolder) &&
                    styles.createFolderSubmitDisabled,
                  pressed && styles.fabPressed,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Créer"
              >
                {creatingFolder ? (
                  <ActivityIndicator color={colors.bgPrimary} size="small" />
                ) : (
                  <Text style={styles.createFolderSubmitText}>Créer</Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={cameraChooserOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setCameraChooserOpen(false)}
      >
        <View style={styles.pickerOverlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setCameraChooserOpen(false)}
          />
          <View
            style={[
              styles.pickerSheet,
              { paddingBottom: Math.max(insets.bottom, space.sm) + space.lg },
            ]}
          >
            <View style={styles.pickerHandle} />
            <OxText variant="title">Caméra</OxText>
            <OxText variant="caption" style={styles.pickerHint}>
              Capturer une photo ou une vidéo — chiffrement local dans le coffre.
            </OxText>
            <Pressable
              onPress={() => {
                setCameraChooserOpen(false);
                void openCamera('image');
              }}
              style={styles.chooserRow}
              accessibilityRole="button"
              accessibilityLabel="Photo"
            >
              <Camera size={20} color={colors.text} />
              <Text style={styles.chooserRowLabel}>Photo</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setCameraChooserOpen(false);
                void openCamera('video');
              }}
              style={styles.chooserRow}
              accessibilityRole="button"
              accessibilityLabel="Vidéo"
            >
              <Video size={20} color={colors.text} />
              <Text style={styles.chooserRowLabel}>Vidéo</Text>
            </Pressable>
            <Pressable
              onPress={() => setCameraChooserOpen(false)}
              style={styles.pickerCancel}
              accessibilityRole="button"
              accessibilityLabel="Annuler"
            >
              <Text style={styles.pickerCancelLabel}>Annuler</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      <VaultVoiceRecordSheet
        visible={voiceRecordOpen}
        busy={uploading}
        onClose={() => setVoiceRecordOpen(false)}
        onRecorded={async (bytes, mimeType) => {
          setUploading(true);
          try {
            await sealVoiceRecording(bytes, mimeType);
          } finally {
            wipeBytes(bytes);
            setUploading(false);
          }
        }}
      />

      <Modal
        visible={metadataModalOpen}
        transparent
        animationType="fade"
        onRequestClose={closeMetadataModal}
      >
        <View style={styles.pickerOverlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            disabled={rescanningMetadata}
            onPress={closeMetadataModal}
          />
          <View
            style={[
              styles.pickerSheet,
              styles.metaSheet,
              { paddingBottom: Math.max(insets.bottom, space.sm) + space.lg },
            ]}
          >
            <View style={styles.pickerHandle} />
            <View style={styles.metaSheetHeader}>
              <OxText variant="title">Métadonnées</OxText>
              <Pressable
                onPress={() => {
                  void rescanAllMetadata();
                }}
                disabled={rescanningMetadata || items.length === 0}
                style={styles.metaRescanBtn}
                accessibilityRole="button"
                accessibilityLabel="Rescanner les métadonnées"
              >
                {rescanningMetadata ? (
                  <ActivityIndicator color={colors.primary} size="small" />
                ) : (
                  <RefreshCw size={16} color={colors.primary} />
                )}
                <Text style={styles.metaRescanBtnText}>Rescanner</Text>
              </Pressable>
            </View>
            <OxText variant="caption" style={styles.pickerHint}>
              Marqueurs détectés par scan local (EXIF, GPS, XMP, IPTC, atomes
              MP4…). Pas de valeurs brutes GPS / appareil — chiffrement at-rest
              inchangé.
            </OxText>

            <ScrollView
              style={styles.metaSheetScroll}
              contentContainerStyle={styles.metaSheetScrollContent}
              showsVerticalScrollIndicator={false}
            >
              {viewerItem ? (
                <MetadataResidueCard item={viewerItem} eyebrow="Média ouvert" />
              ) : null}

              {vaultMetadataClean && !viewerItem ? (
                <View style={styles.metaCleanBlock}>
                  <MetadataStatusPill residueCount={0} />
                  <Text style={styles.metaCleanBody}>
                    {items.length === 0
                      ? 'Le coffre est vide — importez un média pour lancer un scan.'
                      : 'Aucun marqueur résiduel sur les médias du coffre.'}
                  </Text>
                </View>
              ) : null}

              {listedResidueItems.length > 0 ? (
                <>
                  <Text style={styles.metaSectionLabel}>
                    Médias avec marqueurs ({listedResidueItems.length}
                    {viewerItem && (viewerItem.metadataResidueCount ?? 0) > 0
                      ? ' + ouvert'
                      : ''}
                    )
                  </Text>
                  {listedResidueItems.map((item) => (
                    <MetadataResidueCard key={item.id} item={item} />
                  ))}
                </>
              ) : null}

              {vaultMetadataClean &&
              viewerItem &&
              (viewerItem.metadataResidueCount ?? 0) === 0 ? (
                <View style={styles.metaCleanBlock}>
                  <Text style={styles.metaCleanBody}>
                    Aucun autre média du coffre n’a de marqueur résiduel.
                  </Text>
                </View>
              ) : null}
            </ScrollView>

            {!rescanningMetadata ? (
              <Pressable
                onPress={closeMetadataModal}
                style={styles.pickerCancel}
                accessibilityRole="button"
                accessibilityLabel="Fermer"
              >
                <Text style={styles.pickerCancelLabel}>Fermer</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </Modal>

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

      <Modal
        visible={viewerItem != null}
        animationType="fade"
        presentationStyle="fullScreen"
        statusBarTranslucent={Platform.OS === 'android'}
        onRequestClose={closeViewer}
      >
        <GestureHandlerRootView style={styles.viewer}>
          {viewerLoading ? (
            <ViewerSwipeHost
              onSwipeNext={onViewerSwipeNext}
              onSwipePrev={onViewerSwipePrev}
              style={styles.center}
            >
              <ActivityIndicator color={colors.primary} size="large" />
              <Text style={styles.decryptHint}>Déchiffrement en mémoire…</Text>
            </ViewerSwipeHost>
          ) : viewerItem ? (
            <>
              {cropSheetOpen && viewerItem.kind === 'image' ? (
                <VaultCropEditor
                  visible={cropSheetOpen}
                  sourceUri={viewerUri}
                  mimeType={viewerItem.mimeType}
                  topReserve={Math.max(insets.top, space.sm) + 52}
                  bottomReserve={Math.max(insets.bottom, space.sm) + 96}
                  busy={cropBusy}
                  onBusyChange={setCropBusy}
                  onError={setCropError}
                  onConfirm={saveCroppedImage}
                  editorRef={cropEditorRef}
                />
              ) : (
                <MediaViewerContent
                  item={viewerItem}
                  uri={viewerUri}
                  onToggleChrome={toggleViewerChrome}
                  onSwipeNext={onViewerSwipeNext}
                  onSwipePrev={onViewerSwipePrev}
                />
              )}

              {viewerChromeVisible || cropSheetOpen ? (
                <>
                  <Pressable
                    onPress={closeViewer}
                    style={[
                      styles.viewerCloseFab,
                      { top: Math.max(insets.top, space.sm) + space.xs },
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel="Fermer"
                  >
                    <X size={22} color={colors.text} />
                  </Pressable>

                  <LiquidGlassToolbar
                    bottomInset={insets.bottom}
                    mode={cropSheetOpen ? 'crop' : 'default'}
                    clean={(viewerItem.metadataResidueCount ?? 0) === 0}
                    cleaning={viewerCleaning}
                    sharing={viewerSharing}
                    cropBusy={cropBusy}
                    onAnalyser={() => setAnalyserOpen(true)}
                    onNettoyer={() => {
                      void recleanViewerItem();
                    }}
                    onPartager={() => {
                      void shareViewerItem();
                    }}
                    onModifier={onModifierPress}
                    onSupprimer={() => confirmDelete(viewerItem)}
                    onCropCancel={() => {
                      setCropSheetOpen(false);
                      setCropError(null);
                    }}
                    onCropZoomOut={() => cropEditorRef.current?.zoomOut()}
                    onCropZoomIn={() => cropEditorRef.current?.zoomIn()}
                    onCropReset={() => cropEditorRef.current?.reset()}
                    onCropConfirm={() => {
                      void cropEditorRef.current?.confirm();
                    }}
                  />
                </>
              ) : null}

              {cropError ? (
                <Pressable
                  onPress={() => setCropError(null)}
                  style={[
                    styles.viewerToast,
                    {
                      bottom: Math.max(insets.bottom, space.sm) + 88,
                    },
                  ]}
                  accessibilityRole="text"
                  accessibilityLabel={cropError}
                >
                  <Text style={styles.viewerToastText}>{cropError}</Text>
                </Pressable>
              ) : null}

              {viewerToast ? (
                <Pressable
                  onPress={() => setViewerToast(null)}
                  style={[
                    styles.viewerToast,
                    {
                      bottom:
                        Math.max(insets.bottom, space.sm) +
                        (viewerChromeVisible || cropSheetOpen ? 88 : space.lg),
                    },
                  ]}
                  accessibilityRole="text"
                  accessibilityLabel={viewerToast}
                >
                  <Text style={styles.viewerToastText}>{viewerToast}</Text>
                </Pressable>
              ) : null}
            </>
          ) : null}
        </GestureHandlerRootView>
      </Modal>

      <VaultMetadataAnalyserOverlay
        visible={analyserOpen && viewerItem != null}
        itemId={viewerItem?.id ?? null}
        onClose={() => setAnalyserOpen(false)}
        onScanned={onAnalyserScanned}
        onDetails={() => {
          setAnalyserOpen(false);
          setMetadataModalOpen(true);
        }}
      />
    </View>
  );
}

type MetadataResidueCardProps = {
  item: MediaVaultItem;
  eyebrow?: string;
};

function MetadataResidueCard({ item, eyebrow }: MetadataResidueCardProps) {
  const scanned = formatScannedAtFr(item.scannedAt);
  const residue = item.metadataResidueCount ?? 0;
  return (
    <View style={styles.metaCard}>
      {eyebrow ? <Text style={styles.metaCardEyebrow}>{eyebrow}</Text> : null}
      <Text style={styles.metaCardTitle} numberOfLines={2}>
        {itemDisplayName(item)}
      </Text>
      <Text style={styles.metaCardMeta}>
        {mediaKindLabelFr(item.kind)} · {formatBytes(item.sizeBytes)}
        {scanned ? ` · Scan ${scanned}` : ''}
      </Text>
      {residue > 0 ? (
        <>
          <View style={styles.metaCardPillRow}>
            <MetadataStatusPill residueCount={residue} />
          </View>
          {residueLabelsFr(item.metadataFlags ?? []).map((label) => (
            <Text key={label} style={styles.metaCardFlag}>
              · {label}
            </Text>
          ))}
        </>
      ) : (
        <View style={styles.metaCardPillRow}>
          <MetadataStatusPill residueCount={0} />
        </View>
      )}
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
          if (decrypted) {
            wipeBytes(decrypted.bytes);
          }
          return;
        }
        try {
          const uri = bytesToDataUri(decrypted.item.mimeType, decrypted.bytes);
          cachePreviewUri(item.id, uri);
          if (!cancelled) {
            setThumbUri(uri);
          }
        } finally {
          wipeBytes(decrypted.bytes);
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
      : item.kind === 'audio'
        ? 'Audio chiffré'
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
          ) : item.kind === 'audio' ? (
            <Mic size={28} color={colors.textMuted} strokeWidth={1.5} />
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
      {item.kind === 'video' || item.kind === 'audio' ? (
        <View style={styles.playBadge}>
          {item.kind === 'audio' ? (
            <Mic size={12} color={colors.text} />
          ) : (
            <Play size={12} color={colors.text} fill={colors.text} />
          )}
        </View>
      ) : null}
      {(item.metadataResidueCount ?? 0) > 0 ? (
        <View
          style={styles.metaBadge}
          accessibilityLabel={`Métadonnées résiduelles : ${item.metadataResidueCount}`}
        >
          <Text style={styles.metaBadgeText}>{item.metadataResidueCount}</Text>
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
  onToggleChrome: () => void;
  onSwipeNext: () => void;
  onSwipePrev: () => void;
};

function createAlbumSwipeGesture(
  onSwipeNext: () => void,
  onSwipePrev: () => void,
) {
  return Gesture.Pan()
    .activeOffsetX([-28, 28])
    .failOffsetY([-24, 24])
    .onEnd((e) => {
      'worklet';
      const { translationX, translationY } = e;
      if (Math.abs(translationX) < VIEWER_SWIPE_THRESHOLD_PX) {
        return;
      }
      // Require clear horizontal dominance so vertical scrubbing / scroll stays free.
      if (Math.abs(translationX) <= Math.abs(translationY) * 1.2) {
        return;
      }
      if (translationX < 0) {
        runOnJS(onSwipeNext)();
      } else {
        runOnJS(onSwipePrev)();
      }
    });
}

function ViewerSwipeHost({
  onSwipeNext,
  onSwipePrev,
  style,
  children,
}: {
  onSwipeNext: () => void;
  onSwipePrev: () => void;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const swipeGesture = useMemo(
    () => createAlbumSwipeGesture(onSwipeNext, onSwipePrev),
    [onSwipeNext, onSwipePrev],
  );
  return (
    <GestureDetector gesture={swipeGesture}>
      <View
        style={style}
        accessibilityHint="Balayer vers la gauche pour le média suivant, vers la droite pour le précédent"
      >
        {children}
      </View>
    </GestureDetector>
  );
}

function MediaViewerContent({
  item,
  uri,
  onToggleChrome,
  onSwipeNext,
  onSwipePrev,
}: MediaViewerContentProps) {
  const { width: winW, height: winH } = useWindowDimensions();

  const swipeGesture = useMemo(
    () => createAlbumSwipeGesture(onSwipeNext, onSwipePrev),
    [onSwipeNext, onSwipePrev],
  );
  const videoEdgeSwipeLeft = useMemo(
    () => createAlbumSwipeGesture(onSwipeNext, onSwipePrev),
    [onSwipeNext, onSwipePrev],
  );
  const videoEdgeSwipeRight = useMemo(
    () => createAlbumSwipeGesture(onSwipeNext, onSwipePrev),
    [onSwipeNext, onSwipePrev],
  );

  const swipeA11yHint =
    'Balayer vers la gauche pour le média suivant, vers la droite pour le précédent';

  if (item.kind === 'file') {
    return (
      <GestureDetector gesture={swipeGesture}>
        <View
          style={styles.fileViewer}
          accessibilityHint={swipeA11yHint}
        >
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
      </GestureDetector>
    );
  }

  if (item.kind === 'audio') {
    return (
      <GestureDetector gesture={swipeGesture}>
        <View style={styles.audioViewer} accessibilityHint={swipeA11yHint}>
          <Pressable
            onPress={onToggleChrome}
            style={styles.audioViewerTap}
            accessibilityRole="button"
            accessibilityLabel="Afficher ou masquer les commandes"
          >
            <View style={styles.fileViewerIcon}>
              <Mic size={40} color={colors.textSecondary} strokeWidth={1.5} />
            </View>
            <Text style={styles.fileViewerName}>
              {item.filename ?? 'Note vocale'}
            </Text>
            <Text style={styles.fileViewerMeta}>{formatBytes(item.sizeBytes)}</Text>
          </Pressable>
          {uri ? <VaultAudioPlayer uri={uri} /> : null}
        </View>
      </GestureDetector>
    );
  }

  if (!uri) {
    return null;
  }

  const mediaFrameStyle: StyleProp<ViewStyle> = {
    width: winW,
    height: winH,
  };

  return (
    <View
      style={styles.viewerStage}
      accessibilityHint={swipeA11yHint}
    >
      {item.kind === 'video' ? (
        <>
          <View style={[styles.viewerMediaFrame, mediaFrameStyle]}>
            <VaultVideoPlayer uri={uri} style={styles.viewerMedia} />
          </View>
          <GestureDetector gesture={videoEdgeSwipeLeft}>
            <View
              style={styles.viewerSwipeEdgeLeft}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            />
          </GestureDetector>
          <GestureDetector gesture={videoEdgeSwipeRight}>
            <View
              style={styles.viewerSwipeEdgeRight}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            />
          </GestureDetector>
          <Pressable
            style={styles.viewerVideoTapZone}
            onPress={onToggleChrome}
            accessibilityRole="button"
            accessibilityLabel="Afficher ou masquer les commandes"
            accessibilityHint={swipeA11yHint}
          />
        </>
      ) : (
        <GestureDetector gesture={swipeGesture}>
          <View style={[styles.viewerMediaFrame, mediaFrameStyle]}>
            <Pressable
              style={styles.viewerMedia}
              onPress={onToggleChrome}
              accessibilityRole="image"
              accessibilityLabel="Photo chiffrée"
              accessibilityHint={`Afficher ou masquer les commandes. ${swipeA11yHint}`}
            >
              <Image
                source={{ uri }}
                style={styles.viewerMedia}
                resizeMode="contain"
              />
            </Pressable>
          </View>
        </GestureDetector>
      )}
    </View>
  );
}

function VaultAudioPlayer({ uri }: { uri: string }) {
  const player = useAudioPlayer(uri);
  const status = useAudioPlayerStatus(player);
  const playing = status.playing;

  return (
    <View style={styles.audioPlayer}>
      <Pressable
        onPress={() => {
          if (playing) {
            player.pause();
          } else {
            if (status.currentTime >= status.duration && status.duration > 0) {
              player.seekTo(0);
            }
            player.play();
          }
        }}
        style={styles.audioPlayBtn}
        accessibilityRole="button"
        accessibilityLabel={playing ? 'Pause' : 'Lecture'}
      >
        {playing ? (
          <Text style={styles.audioPlayLabel}>Pause</Text>
        ) : (
          <>
            <Play size={18} color={colors.bgPrimary} fill={colors.bgPrimary} />
            <Text style={styles.audioPlayLabel}>Lecture</Text>
          </>
        )}
      </Pressable>
    </View>
  );
}

function VaultVideoPlayer({
  uri,
  style,
}: {
  uri: string;
  style?: StyleProp<ViewStyle>;
}) {
  const player = useVideoPlayer(uri, (p) => {
    p.loop = false;
  });

  return (
    <VideoView
      player={player}
      style={style ?? styles.viewerMedia}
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
    throw new Error('Média introuvable dans le coffre.');
  }

  try {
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
  } finally {
    wipeBytes(decrypted.bytes);
  }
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
  if (mime.startsWith('audio/')) {
    if (mime.includes('wav')) {
      return 'wav';
    }
    if (mime.includes('mpeg') || mime.includes('mp3')) {
      return 'mp3';
    }
    if (mime.includes('ogg')) {
      return 'ogg';
    }
    return 'm4a';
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
  headerTitleBlock: {
    gap: space.xs,
  },
  brand: {
    color: colors.text,
    fontSize: typography.screenTitle,
    fontFamily: typography.fontFamilyHeavy,
    letterSpacing: -0.4,
  },
  metaHeaderStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    flexWrap: 'wrap',
  },
  metaHeaderStatusHint: {
    color: colors.warning,
    fontSize: typography.meta,
    fontFamily: typography.fontFamilyMedium,
  },
  metaStatusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
    borderWidth: 1,
    alignSelf: 'flex-start',
  },
  metaStatusPillClean: {
    backgroundColor: colors.successMuted,
    borderColor: 'rgba(34, 197, 94, 0.35)',
  },
  metaStatusPillWarn: {
    backgroundColor: colors.warningMuted,
    borderColor: 'rgba(251, 191, 36, 0.4)',
  },
  metaStatusPillText: {
    fontSize: 11,
    fontFamily: typography.fontFamilySemi,
    letterSpacing: 0.2,
  },
  metaStatusPillTextClean: {
    color: colors.success,
  },
  metaStatusPillTextWarn: {
    color: colors.warning,
  },
  stripRow: {
    marginTop: space.xs,
  },
  stripLabelBlock: {
    gap: 2,
  },
  stripLabel: {
    color: colors.text,
    fontSize: typography.meta,
    fontFamily: typography.fontFamilySemi,
  },
  stripHint: {
    color: colors.textMuted,
    fontSize: typography.meta,
    fontFamily: typography.fontFamilyMedium,
  },
  metaViewLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 6,
    alignSelf: 'flex-start',
    paddingVertical: 2,
  },
  metaViewLinkInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 2,
    paddingHorizontal: 2,
  },
  metaViewLinkText: {
    color: colors.primary,
    fontSize: typography.meta,
    fontFamily: typography.fontFamilySemi,
  },
  metaViewLinkSubtle: {
    color: colors.textMuted,
    fontSize: 11,
    fontFamily: typography.fontFamilyMedium,
  },
  metaSheet: {
    maxHeight: '80%',
  },
  metaSheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
  },
  metaRescanBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: radius.pill,
    backgroundColor: colors.primaryMuted,
  },
  metaRescanBtnText: {
    color: colors.primary,
    fontSize: typography.meta,
    fontFamily: typography.fontFamilySemi,
  },
  metaSheetScroll: {
    flexGrow: 0,
    maxHeight: 420,
  },
  metaSheetScrollContent: {
    gap: space.sm,
    paddingBottom: space.sm,
  },
  metaSectionLabel: {
    color: colors.textMuted,
    fontSize: typography.meta,
    fontFamily: typography.fontFamilySemi,
    marginTop: space.xs,
  },
  metaCard: {
    backgroundColor: colors.surfaceElevated,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: space.md,
    paddingVertical: space.md,
    gap: 4,
  },
  metaCardEyebrow: {
    color: colors.primary,
    fontSize: typography.meta,
    fontFamily: typography.fontFamilySemi,
    marginBottom: 2,
  },
  metaCardTitle: {
    color: colors.text,
    fontSize: typography.body,
    fontFamily: typography.fontFamilySemi,
  },
  metaCardMeta: {
    color: colors.textMuted,
    fontSize: typography.meta,
    fontFamily: typography.fontFamily,
  },
  metaCardFlag: {
    color: colors.textSecondary,
    fontSize: typography.meta,
    fontFamily: typography.fontFamily,
    lineHeight: 18,
  },
  metaCardPillRow: {
    marginTop: 6,
    alignSelf: 'flex-start',
  },
  metaCleanBlock: {
    alignItems: 'center',
    paddingVertical: space.xl,
    gap: space.sm,
  },
  metaCleanBody: {
    color: colors.textMuted,
    fontSize: typography.meta,
    fontFamily: typography.fontFamily,
    textAlign: 'center',
    lineHeight: 18,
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
  emptyFolderCta: {
    marginTop: space.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: radius.button,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceElevated,
  },
  emptyFolderCtaText: {
    color: colors.primary,
    fontSize: typography.meta,
    fontFamily: typography.fontFamilySemi,
  },
  fileBreadcrumbScroll: {
    marginTop: space.sm,
    maxHeight: 36,
  },
  fileBreadcrumbRow: {
    alignItems: 'center',
    gap: 2,
    paddingVertical: 2,
  },
  fileBreadcrumbSeg: {
    flexDirection: 'row',
    alignItems: 'center',
    maxWidth: 140,
  },
  fileBreadcrumbSep: {
    color: colors.textMuted,
    fontSize: typography.meta,
    fontFamily: Platform.select({
      ios: 'Menlo',
      android: 'monospace',
      default: 'monospace',
    }),
    marginHorizontal: 2,
  },
  fileBreadcrumbChip: {
    paddingVertical: 4,
    paddingHorizontal: 4,
  },
  fileBreadcrumbText: {
    color: colors.textMuted,
    fontSize: typography.meta,
    fontFamily: Platform.select({
      ios: 'Menlo',
      android: 'monospace',
      default: 'monospace',
    }),
  },
  fileBreadcrumbTextActive: {
    color: colors.text,
  },
  fileListContent: {
    flexGrow: 1,
    paddingHorizontal: space.md,
    paddingTop: space.sm,
  },
  fileRowSep: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.borderSubtle,
    marginLeft: 48,
  },
  fileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: 12,
    paddingHorizontal: space.sm,
    minHeight: 52,
  },
  fileRowPressed: {
    backgroundColor: 'rgba(255,255,255,0.04)',
  },
  fileRowSelected: {
    backgroundColor: colors.primaryMuted,
  },
  fileRowIcon: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fileRowBody: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  fileRowName: {
    color: colors.text,
    fontSize: typography.body,
    fontFamily: Platform.select({
      ios: 'Menlo',
      android: 'monospace',
      default: 'monospace',
    }),
  },
  fileRowMeta: {
    color: colors.textMuted,
    fontSize: typography.micro,
    fontFamily: typography.fontFamily,
  },
  fileRowCheck: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: colors.textMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  createFolderSheet: {
    backgroundColor: colors.bgModal,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: space.xl,
    paddingTop: space.md,
    gap: space.md,
  },
  createFolderInput: {
    backgroundColor: colors.input,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.input,
    color: colors.text,
    fontSize: typography.body,
    fontFamily: typography.fontFamily,
    paddingHorizontal: space.md,
    paddingVertical: Platform.OS === 'ios' ? 14 : 10,
  },
  createFolderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: space.md,
    marginTop: space.sm,
  },
  createFolderCancel: {
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  createFolderCancelText: {
    color: colors.textSecondary,
    fontSize: typography.body,
    fontFamily: typography.fontFamilyMedium,
  },
  createFolderSubmit: {
    minWidth: 96,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.lg,
    paddingVertical: space.sm + 2,
    borderRadius: radius.button,
    backgroundColor: colors.primary,
  },
  createFolderSubmitDisabled: {
    opacity: 0.45,
  },
  createFolderSubmitText: {
    color: colors.bgPrimary,
    fontSize: typography.body,
    fontFamily: typography.fontFamilySemi,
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
  metaBadge: {
    position: 'absolute',
    top: 4,
    left: 4,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 4,
    backgroundColor: colors.warning,
    alignItems: 'center',
    justifyContent: 'center',
  },
  metaBadgeText: {
    color: colors.bgPrimary,
    fontSize: 10,
    fontFamily: typography.fontFamilySemi,
    lineHeight: 12,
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
    backgroundColor: '#000000',
  },
  viewerStage: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#000000',
    overflow: 'hidden',
  },
  viewerMediaFrame: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  viewerMedia: {
    width: '100%',
    height: '100%',
  },
  viewerVideoTapZone: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: '22%',
    zIndex: 4,
  },
  viewerSwipeEdgeLeft: {
    position: 'absolute',
    top: 0,
    left: 0,
    bottom: '28%',
    width: VIEWER_VIDEO_SWIPE_EDGE_PX,
    zIndex: 5,
  },
  viewerSwipeEdgeRight: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: '28%',
    width: VIEWER_VIDEO_SWIPE_EDGE_PX,
    zIndex: 5,
  },
  viewerCloseFab: {
    position: 'absolute',
    left: space.md,
    zIndex: 12,
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 22,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  viewerChromeTop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 10,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
  },
  viewerChromeBottom: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    zIndex: 10,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
  },
  viewerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    gap: space.sm,
  },
  viewerBtn: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 20,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  viewerToast: {
    position: 'absolute',
    alignSelf: 'center',
    left: space.lg,
    right: space.lg,
    zIndex: 20,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: 'rgba(28, 28, 32, 0.94)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  viewerToastText: {
    color: colors.text,
    fontSize: typography.meta,
    fontFamily: typography.fontFamilyMedium,
    textAlign: 'center',
  },
  chooserRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.md,
    paddingHorizontal: space.sm,
    borderRadius: radius.md,
    backgroundColor: colors.bgElevated,
  },
  chooserRowLabel: {
    color: colors.text,
    fontSize: typography.body,
    fontFamily: typography.fontFamilySemi,
  },
  audioViewer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.xl,
    gap: space.lg,
    backgroundColor: '#000000',
  },
  audioViewerTap: {
    alignItems: 'center',
    gap: space.sm,
  },
  audioPlayer: {
    width: '100%',
    maxWidth: 280,
    alignItems: 'center',
  },
  audioPlayBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    minHeight: 48,
    paddingHorizontal: space.xl,
    borderRadius: radius.pill,
    backgroundColor: colors.primary,
  },
  audioPlayLabel: {
    color: colors.bgPrimary,
    fontSize: typography.body,
    fontFamily: typography.fontFamilySemi,
  },
  metaDetailPanel: {
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    gap: 6,
  },
  metaDetailStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
  },
  metaDetailLine: {
    color: colors.textSecondary,
    fontSize: typography.meta,
    fontFamily: typography.fontFamily,
    lineHeight: 18,
  },
  fileViewer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.xl,
    gap: space.sm,
    backgroundColor: colors.bgPrimary,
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
