import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Inbox,
  Settings,
  UserPlus,
} from '../components/icons/lucide';
import { useAndroidBackHandler } from '../hooks/useAndroidBackHandler';

import {
  TgChatRow,
  TgFab,
  TgSearchBar,
  TgTabBar,
  floatingTabBarReservedHeight,
  type TgTabId,
} from '../components/shell';
import { OxButton, OxModal, OxText } from '../components/ui';
import {
  getConversationRepository,
  resolveConversationTitle,
  type Conversation,
  type VaultBackend,
} from '../conversations';
import {
  loadIdentity,
  readNetworkFingerprint,
  wipeIdentitySecrets,
  fingerprintsEqual,
  type IdentityKeypair,
} from '../crypto';
import {
  getCachedFriendStatus,
  subscribeFriends,
  warmFriends,
} from '../friends';
import { getMessageRepository, type ChatMessage } from '../messages';
import {
  ensureCircuitAndConnect,
  ensureDecoyTrafficStarted,
  ensureRelaySubscribed,
  getRelayClient,
  subscribeIngestFailures,
} from '../network';
import {
  getWebRtcCallSession,
  ingestLiveCallSignal,
  ingestRelayDeliveries,
  registerIncomingCallNavigation,
} from '../services';
import { warmBlocklist } from '../moderation';
import { colors, space, typography } from '../constants/theme';
import {
  SecureSearchBar,
  type SecureSearchBarHandle,
} from '../keyboard';

/** FAB (58) + space above floating pill so list clears raised TgFab. */
const FAB_CLEARANCE = 58 + 52;

import { AudioCallScreen } from './AudioCallScreen';
import { AddContactScreen } from './AddContactScreen';
import { CallsScreen, type CallContact } from './CallsScreen';
import { ConversationDetailScreen } from './ConversationDetailScreen';
import { CreateInviteScreen } from './CreateInviteScreen';
import { MyIdentityQrScreen } from './MyIdentityQrScreen';
import {
  ScanInviteScreen,
  type ScanDoneResult,
  type ScanMode,
} from './ScanInviteScreen';
import { AliasSettingsScreen } from './AliasSettingsScreen';
import { DefenseDetailScreen } from './DefenseDetailScreen';
import { ProfileScreen } from './ProfileScreen';
import { SecurityDeepAnalysisScreen } from './SecurityDeepAnalysisScreen';
import { SecurityProtocolsScreen } from './SecurityProtocolsScreen';
import { SecuritySettingsScreen } from './SecuritySettingsScreen';
import { ProtocolDetailScreen } from './ProtocolDetailScreen';
import type { DefenseFeatureId } from '../security/defenseCatalog';
import type { ProtocolId } from '../security/protocolCatalog';
import { SettingsScreen } from './SettingsScreen';
import { MediaVaultScreen } from './MediaVaultScreen';
import {
  listPendingIncomingRequests,
  subscribeContactRequests,
  warmContactService,
} from '../services/contactService';

type HubView =
  | { name: 'tabs' }
  | { name: 'create' }
  | { name: 'add-contact' }
  /** Camera scanner — secondary; join flow returns to Mon QR. */
  | { name: 'scan'; mode: ScanMode; fromQrHub?: boolean }
  /** Primary QR entry: own QR + prefs + FAB → scanner. */
  | { name: 'identity-qr' }
  /** Settings stack — opened from Chat/Contacts gear (not a tab). */
  | { name: 'settings' }
  /** Alias OX- copy / QR / ghost / regen — opened from Profil. */
  | { name: 'alias-settings' }
  /** Inventaire honnête des protocoles crypto / protections. */
  | { name: 'security-protocols' }
  /** Analyse approfondie : failles, solutions, matrice forensic. */
  | { name: 'security-deep-analysis'; from?: 'security-protocols' }
  /** Détail d’un protocole listé sur Profil → Protocoles. */
  | { name: 'protocol-detail'; protocolId: ProtocolId }
  /** Détail Verrouillage & Défense (Profil). */
  | { name: 'defense-detail'; featureId: DefenseFeatureId }
  /** Sécurité avancée (PIN) ouverte depuis une fiche Défense. */
  | { name: 'security-settings'; fromDefense?: DefenseFeatureId }
  | { name: 'detail'; conversationId: string }
  | {
      name: 'call';
      conversationId: string;
      peerFingerprint: string;
      peerLabel: string;
      outgoing: boolean;
      acceptedFromPopup?: boolean;
    };

type ConversationsHubProps = {
  vaultBackend: VaultBackend;
  screenNativeReady: boolean;
  onSessionLocked: () => void;
};

type ChatPreview = {
  conversation: Conversation;
  lastMessage: ChatMessage | null;
  unreadCount: number;
};

export function ConversationsHub({
  vaultBackend,
  screenNativeReady: _screenNativeReady,
  onSessionLocked,
}: ConversationsHubProps) {
  const insets = useSafeAreaInsets();
  const tabBottomPad = floatingTabBarReservedHeight(insets.bottom);
  /** Scroll/list clearance under floating pill (+ FAB on chats/contacts). */
  const listBottomPad = tabBottomPad + FAB_CLEARANCE;
  const tabContentBottomPad = tabBottomPad + space.xl;

  const [view, setView] = useState<HubView>({ name: 'tabs' });
  const [tab, setTab] = useState<TgTabId>('chats');
  const [identity, setIdentity] = useState<IdentityKeypair | null>(null);
  const [previews, setPreviews] = useState<ChatPreview[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [contactSearch, setContactSearch] = useState('');
  const [contactSearchKbOpen, setContactSearchKbOpen] = useState(false);
  const contactSearchRef = useRef<SecureSearchBarHandle>(null);
  const [pendingIncomingCount, setPendingIncomingCount] = useState(0);
  const [fabMenu, setFabMenu] = useState(false);
  const [callTarget, setCallTarget] = useState<CallContact | null>(null);
  const [friendVersion, setFriendVersion] = useState(0);

  const reloadList = useCallback(async () => {
    const repo = getConversationRepository();
    const msgRepo = getMessageRepository();
    const conversations = await repo.listConversations();
    const next: ChatPreview[] = [];
    for (const conversation of conversations) {
      const messages = await msgRepo.listMessages(conversation.id);
      const lastMessage = messages.length > 0 ? messages[messages.length - 1]! : null;
      const unreadCount = messages.filter(
        (m) => m.direction === 'inbound' && m.readAt == null,
      ).length;
      next.push({ conversation, lastMessage, unreadCount });
    }
    next.sort((a, b) => {
      const at = a.lastMessage?.createdAt ?? a.conversation.createdAt;
      const bt = b.lastMessage?.createdAt ?? b.conversation.createdAt;
      return bt - at;
    });
    setPreviews(next);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      setError(null);
      try {
        await warmBlocklist();
        const id = await loadIdentity();
        if (cancelled) {
          if (id) wipeIdentitySecrets(id);
          return;
        }
        if (!id) {
          const fp = await readNetworkFingerprint();
          setError(
            fp
              ? 'Impossible de charger l’identité. Réessayez de déverrouiller.'
              : 'Aucune identité enregistrée. Créez-en une depuis l’écran coffre.',
          );
          return;
        }
        setIdentity(id);
        // Train & wagons metronome — vault-open path (WS onopen also startTransport).
        ensureDecoyTrafficStarted();
        await warmFriends();
        // Register alias + subscribe blind mailbox with identity (not warm-only).
        await warmContactService(id);
        await reloadList();
        try {
          const { getSessionKeyRotationState, maybeRotateSessionKeys } =
            await import('../services/security/keyRotation');
          const { announceSessionKeyEpoch } = await import(
            '../network/messaging'
          );
          const before = await getSessionKeyRotationState();
          const after = await maybeRotateSessionKeys();
          if (after.epoch > before.epoch) {
            void announceSessionKeyEpoch(id, after.epoch).catch(() => {});
          }
        } catch {
          /* rotation is best-effort */
        }
        try {
          await ensureCircuitAndConnect(id);
          const { refreshAliasMailboxSubscription } = await import(
            '../services/contactService'
          );
          await refreshAliasMailboxSubscription();
        } catch {
          /* état relais affiché dans la bannière */
        }
      } catch (e) {
        if (!cancelled) {
          // SecureStore / auth rejection — not “missing identity”.
          setError(e instanceof Error ? e.message : String(e));
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadList]);

  useEffect(() => {
    if (!identity) {
      return;
    }
    const client = getRelayClient();
    return client.subscribe((ev) => {
      if (ev.type === 'delivery') {
        void ingestRelayDeliveries(identity, ev.blobs).then(() => reloadList());
      }
      if (ev.type === 'call_signal') {
        ingestLiveCallSignal(identity, ev);
      }
    });
  }, [identity, reloadList]);

  useEffect(() => {
    return subscribeIngestFailures((failure) => {
      setToast(failure.messageFr);
    });
  }, []);

  useEffect(() => {
    if (!identity) {
      return;
    }
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'active') {
        return;
      }
      void ensureCircuitAndConnect(identity).catch(() => {
        /* toast handled by relay listener */
      });
      const client = getRelayClient();
      const state = client.getState();
      if (state === 'disconnected' || state === 'error') {
        void ensureCircuitAndConnect(identity).catch(() => {});
      } else if (state === 'connected' || state === 'subscribed') {
        client.refreshMailbox();
      }
    });
    return () => sub.remove();
  }, [identity]);

  useEffect(() => {
    if (!identity) {
      return;
    }
    getWebRtcCallSession().attachIdentity(identity);
    return registerIncomingCallNavigation((params) => {
      setView({
        name: 'call',
        conversationId: params.conversationId,
        peerFingerprint: params.peerFingerprint,
        peerLabel: params.peerLabel,
        outgoing: false,
        acceptedFromPopup: params.acceptedFromPopup,
      });
    });
  }, [identity]);

  /** Chat list: accepted friends only (validated pseudonyms) + groups. */
  const validatedPreviews = useMemo(() => {
    if (!identity) {
      return [];
    }
    void friendVersion;
    return previews.filter((p) => {
      if (p.conversation.kind === 'group') {
        return true;
      }
      const peer = p.conversation.members.find(
        (m) => !fingerprintsEqual(m.fingerprint, identity.fingerprint),
      );
      if (!peer) {
        return false;
      }
      return getCachedFriendStatus(peer.fingerprint) === 'friends';
    });
  }, [previews, identity, friendVersion]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q || !identity) {
      return validatedPreviews;
    }
    return validatedPreviews.filter((p) => {
      const title = resolveConversationTitle(
        p.conversation,
        identity.fingerprint,
      ).toLowerCase();
      const preview = p.lastMessage?.body.toLowerCase() ?? '';
      return title.includes(q) || preview.includes(q);
    });
  }, [validatedPreviews, search, identity]);

  const unreadTotal = useMemo(
    () => validatedPreviews.reduce((sum, p) => sum + p.unreadCount, 0),
    [validatedPreviews],
  );

  const contacts = useMemo(() => {
    if (!identity) {
      return [];
    }
    void friendVersion;
    type ContactRow = {
      fingerprint: string;
      title: string;
      seed: string;
      conversationId: string;
      canCall: boolean;
    };
    const map = new Map<string, ContactRow>();

    // Prefer DM conversations for message / call actions.
    for (const p of previews) {
      if (p.conversation.kind !== 'dm') {
        continue;
      }
      const peer = p.conversation.members.find(
        (m) => !fingerprintsEqual(m.fingerprint, identity.fingerprint),
      );
      if (!peer) {
        continue;
      }
      // Contacts tab = accepted friends only (scan opens DM; friendship is separate).
      if (getCachedFriendStatus(peer.fingerprint) !== 'friends') {
        continue;
      }
      map.set(peer.fingerprint, {
        fingerprint: peer.fingerprint,
        title: resolveConversationTitle(p.conversation, identity.fingerprint),
        seed: p.conversation.id,
        conversationId: p.conversation.id,
        canCall: true,
      });
    }

    return [...map.values()].sort((a, b) =>
      a.title.localeCompare(b.title, 'fr'),
    );
  }, [previews, identity, friendVersion]);

  const filteredContacts = useMemo(() => {
    const q = contactSearch.trim().toLowerCase();
    if (!q) {
      return contacts;
    }
    return contacts.filter((c) => c.title.toLowerCase().includes(q));
  }, [contacts, contactSearch]);

  useEffect(() => {
    return subscribeFriends(() => setFriendVersion((v) => v + 1));
  }, []);

  useEffect(() => {
    let cancelled = false;
    const refreshPending = () => {
      void listPendingIncomingRequests().then((rows) => {
        if (!cancelled) {
          setPendingIncomingCount(rows.length);
        }
      });
    };
    refreshPending();
    const unsub = subscribeContactRequests(refreshPending);
    return () => {
      cancelled = true;
      unsub();
    };
  }, []);

  const openQrHub = useCallback(() => {
    setView({ name: 'identity-qr' });
  }, []);

  const openJoinScanner = useCallback(() => {
    setView({
      name: 'scan',
      mode: { purpose: 'join' },
      fromQrHub: true,
    });
  }, []);

  const callContacts = useMemo((): CallContact[] => {
    if (!identity) {
      return [];
    }
    void friendVersion;
    const items: CallContact[] = [];
    for (const p of previews) {
      if (p.conversation.kind !== 'dm') {
        continue;
      }
      const peer = p.conversation.members.find(
        (m) => !fingerprintsEqual(m.fingerprint, identity.fingerprint),
      );
      if (!peer) {
        continue;
      }
      // Appels = amis acceptés seulement (comme l’onglet Contacts).
      if (getCachedFriendStatus(peer.fingerprint) !== 'friends') {
        continue;
      }
      items.push({
        conversationId: p.conversation.id,
        peerFingerprint: peer.fingerprint,
        displayName: resolveConversationTitle(p.conversation, identity.fingerprint),
        seed: p.conversation.id,
      });
    }
    items.sort((a, b) => a.displayName.localeCompare(b.displayName, 'fr'));
    return items;
  }, [previews, identity, friendVersion]);

  const startOutgoingCall = useCallback(
    (contact: CallContact) => {
      void (async () => {
        try {
          await ensureRelaySubscribed(identity!);
          setView({
            name: 'call',
            conversationId: contact.conversationId,
            peerFingerprint: contact.peerFingerprint,
            peerLabel: contact.displayName,
            outgoing: true,
          });
        } catch {
          setToast('Connexion impossible pour l’appel.');
        }
      })();
    },
    [identity],
  );

  /**
   * Pop custom hub stack (not React Navigation). Returns true when consumed.
   * At root tabs → false so Android may exit the app.
   */
  const handleHubBack = useCallback((): boolean => {
    switch (view.name) {
      case 'tabs':
        return false;
      case 'create':
        void reloadList();
        setView({ name: 'tabs' });
        setTab('chats');
        return true;
      case 'add-contact':
        void reloadList();
        setView({ name: 'tabs' });
        setTab('contacts');
        return true;
      case 'scan': {
        if (view.fromQrHub || view.mode.purpose === 'join') {
          setView({ name: 'identity-qr' });
          return true;
        }
        if (
          view.mode.purpose === 'attach-dm-peer' ||
          view.mode.purpose === 'add-group-member'
        ) {
          setView({
            name: 'detail',
            conversationId: view.mode.conversationId,
          });
          return true;
        }
        setView({ name: 'tabs' });
        return true;
      }
      case 'identity-qr':
        setView({ name: 'tabs' });
        return true;
      case 'settings':
        setView({ name: 'tabs' });
        return true;
      case 'alias-settings':
        setView({ name: 'tabs' });
        setTab('profile');
        return true;
      case 'protocol-detail':
        setView({ name: 'tabs' });
        setTab('profile');
        return true;
      case 'defense-detail':
        setView({ name: 'tabs' });
        setTab('profile');
        return true;
      case 'security-settings':
        if (view.fromDefense) {
          setView({ name: 'defense-detail', featureId: view.fromDefense });
          return true;
        }
        setView({ name: 'tabs' });
        setTab('profile');
        return true;
      case 'security-protocols':
        setView({ name: 'tabs' });
        return true;
      case 'security-deep-analysis':
        setView(
          view.from === 'security-protocols'
            ? { name: 'security-protocols' }
            : { name: 'tabs' },
        );
        return true;
      case 'call':
        void getWebRtcCallSession().endCall();
        setView({ name: 'tabs' });
        return true;
      case 'detail':
        void reloadList();
        setView({ name: 'tabs' });
        setTab('chats');
        return true;
      default:
        return false;
    }
  }, [reloadList, view]);

  useAndroidBackHandler(handleHubBack);

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.primary} />
        <OxText variant="caption">Chargement de l’identité…</OxText>
      </View>
    );
  }

  if (!identity) {
    return (
      <View style={styles.centerPad}>
        <OxText variant="title" danger>
          {error ?? 'Identité requise.'}
        </OxText>
        <OxButton
          label="Réessayer"
          variant="cyber"
          onPress={() => {
            setLoading(true);
            setError(null);
            void (async () => {
              try {
                const id = await loadIdentity();
                if (!id) {
                  const fp = await readNetworkFingerprint();
                  setError(
                    fp
                      ? 'Impossible de charger l’identité. Réessayez de déverrouiller.'
                      : 'Aucune identité enregistrée. Créez-en une depuis l’écran coffre.',
                  );
                  return;
                }
                setIdentity(id);
                await reloadList();
              } catch (e) {
                setError(e instanceof Error ? e.message : String(e));
              } finally {
                setLoading(false);
              }
            })();
          }}
        />
        <OxButton label="Verrouiller" variant="ghost" onPress={onSessionLocked} />
      </View>
    );
  }

  if (view.name === 'create') {
    return (
      <CreateInviteScreen
        identity={identity}
        onBack={() => {
          handleHubBack();
        }}
        onCreated={() => void reloadList()}
      />
    );
  }

  if (view.name === 'add-contact') {
    return (
      <AddContactScreen
        identity={identity}
        onBack={() => {
          handleHubBack();
        }}
        onAccepted={(conversationId) => {
          void reloadList();
          setView({ name: 'detail', conversationId });
        }}
      />
    );
  }

  if (view.name === 'scan') {
    return (
      <ScanInviteScreen
        identity={identity}
        mode={view.mode}
        onBack={() => {
          handleHubBack();
        }}
        onDone={(result: ScanDoneResult) => {
          setToast(result.message);
          void reloadList();
          if (result.conversationId) {
            setView({ name: 'detail', conversationId: result.conversationId });
          } else if (view.fromQrHub || view.mode.purpose === 'join') {
            setView({ name: 'identity-qr' });
          } else {
            setView({ name: 'tabs' });
          }
          if (result.conversationId) {
            setTab('chats');
          }
        }}
      />
    );
  }

  if (view.name === 'identity-qr') {
    return (
      <MyIdentityQrScreen
        identity={identity}
        onBack={() => {
          handleHubBack();
        }}
        onScan={openJoinScanner}
      />
    );
  }

  if (view.name === 'settings') {
    return (
      <SettingsScreen
        onLock={onSessionLocked}
        onBack={() => {
          handleHubBack();
        }}
      />
    );
  }

  if (view.name === 'alias-settings') {
    return (
      <AliasSettingsScreen
        identity={identity}
        onBack={() => {
          handleHubBack();
        }}
      />
    );
  }

  if (view.name === 'protocol-detail') {
    return (
      <ProtocolDetailScreen
        protocolId={view.protocolId}
        onBack={() => {
          handleHubBack();
        }}
      />
    );
  }

  if (view.name === 'defense-detail') {
    return (
      <DefenseDetailScreen
        featureId={view.featureId}
        onBack={() => {
          handleHubBack();
        }}
        onOpenSecuritySettings={() =>
          setView({
            name: 'security-settings',
            fromDefense: view.featureId,
          })
        }
        onWiped={onSessionLocked}
        onLock={onSessionLocked}
      />
    );
  }

  if (view.name === 'security-settings') {
    return (
      <SecuritySettingsScreen
        onBack={() => {
          handleHubBack();
        }}
      />
    );
  }

  if (view.name === 'security-protocols') {
    return (
      <SecurityProtocolsScreen
        onBack={() => {
          handleHubBack();
        }}
        onOpenDeepAnalysis={() =>
          setView({ name: 'security-deep-analysis', from: 'security-protocols' })
        }
      />
    );
  }

  if (view.name === 'security-deep-analysis') {
    return (
      <SecurityDeepAnalysisScreen
        onBack={() => {
          handleHubBack();
        }}
      />
    );
  }

  if (view.name === 'call') {
    return (
      <AudioCallScreen
        conversationId={view.conversationId}
        peerFingerprint={view.peerFingerprint}
        peerLabel={view.peerLabel}
        identity={identity}
        outgoing={view.outgoing}
        acceptedFromPopup={view.acceptedFromPopup}
        onBack={() => {
          handleHubBack();
        }}
      />
    );
  }

  if (view.name === 'detail') {
    return (
      <ConversationDetailScreen
        conversationId={view.conversationId}
        identity={identity}
        onBack={() => {
          handleHubBack();
        }}
        onScanPeer={() =>
          setView({
            name: 'scan',
            mode: { purpose: 'attach-dm-peer', conversationId: view.conversationId },
          })
        }
        onAddMember={() =>
          setView({
            name: 'scan',
            mode: {
              purpose: 'add-group-member',
              conversationId: view.conversationId,
            },
          })
        }
        onStartCall={() => {
          const conv = previews.find((p) => p.conversation.id === view.conversationId)
            ?.conversation;
          const peer = conv?.members.find(
            (m) => !fingerprintsEqual(m.fingerprint, identity.fingerprint),
          );
          if (!peer) {
            setToast('Correspondant introuvable.');
            return;
          }
          if (getCachedFriendStatus(peer.fingerprint) !== 'friends') {
            setToast('Devenez amis avant d’appeler.');
            return;
          }
          void (async () => {
            try {
              await ensureRelaySubscribed(identity);
              setView({
                name: 'call',
                conversationId: view.conversationId,
                peerFingerprint: peer.fingerprint,
                peerLabel: resolveConversationTitle(conv!, identity.fingerprint),
                outgoing: true,
              });
            } catch {
              setToast('Connexion impossible pour l’appel.');
            }
          })();
        }}
      />
    );
  }

  return (
    <View style={styles.root}>
      {tab === 'chats' ? (
        <View style={styles.flex}>
          <View style={styles.header}>
            <Text style={styles.brand}>MEDUSA OX</Text>
            <Pressable
              hitSlop={12}
              onPress={() => setView({ name: 'settings' })}
              accessibilityLabel="Paramètres"
            >
              <Settings size={22} strokeWidth={2} color={colors.text} />
            </Pressable>
          </View>

          <View style={styles.searchPad}>
            <TgSearchBar
              value={search}
              onChangeText={setSearch}
              placeholder="Rechercher des discussions"
            />
          </View>

          {toast ? (
            <Text style={styles.toast} onPress={() => setToast(null)}>
              {toast}
            </Text>
          ) : null}

          <FlatList
            data={filtered}
            keyExtractor={(item) => item.conversation.id}
            contentContainerStyle={
              filtered.length === 0
                ? [styles.emptyList, { paddingBottom: listBottomPad }]
                : [styles.listContent, { paddingBottom: listBottomPad }]
            }
            ListEmptyComponent={
              <View style={styles.emptyBox}>
                <Text style={styles.emptyTitle}>Aucune discussion</Text>
                <Text style={styles.emptySub}>
                  Acceptez une demande de contact ou scannez un QR, puis
                  validez le handshake pour discuter.
                </Text>
              </View>
            }
            renderItem={({ item }) => (
              <TgChatRow
                title={resolveConversationTitle(item.conversation, identity.fingerprint)}
                preview={
                  item.lastMessage?.body ??
                  (item.conversation.kind === 'dm'
                    ? '1-on-1 · en attente de messages'
                    : 'Groupe · aucun message')
                }
                timeLabel={formatChatTime(
                  item.lastMessage?.createdAt ?? item.conversation.createdAt,
                )}
                unreadCount={item.unreadCount}
                seed={item.conversation.id}
                onPress={() =>
                  setView({
                    name: 'detail',
                    conversationId: item.conversation.id,
                  })
                }
              />
            )}
          />

          <TgFab onPress={() => setFabMenu(true)} />
        </View>
      ) : null}

      {tab === 'contacts' ? (
        <View style={styles.flex}>
          <View style={styles.header}>
            <Text style={styles.brand}>Contacts</Text>
            <View style={styles.headerActions}>
              <Pressable
                hitSlop={12}
                onPress={() => setView({ name: 'add-contact' })}
                accessibilityLabel="Ajouter un contact"
              >
                <UserPlus size={22} strokeWidth={2} color={colors.text} />
              </Pressable>
              <Pressable
                hitSlop={12}
                onPress={() => setView({ name: 'settings' })}
                accessibilityLabel="Paramètres"
              >
                <Settings size={22} strokeWidth={2} color={colors.text} />
              </Pressable>
            </View>
          </View>

          <SecureSearchBar
            ref={contactSearchRef}
            value={contactSearch}
            onChangeText={setContactSearch}
            placeholder="Rechercher un contact"
            onFocusedChange={setContactSearchKbOpen}
            trailingAccessory={
              <Pressable
                style={styles.requestsShortcut}
                hitSlop={8}
                onPress={() => setView({ name: 'add-contact' })}
                accessibilityLabel={
                  pendingIncomingCount > 0
                    ? `Demandes de contacts, ${pendingIncomingCount} en attente`
                    : 'Demandes de contacts'
                }
              >
                <Inbox size={22} strokeWidth={2} color={colors.text} />
                {pendingIncomingCount > 0 ? (
                  <View style={styles.requestsBadge}>
                    <Text style={styles.requestsBadgeText}>
                      {pendingIncomingCount > 99
                        ? '99+'
                        : String(pendingIncomingCount)}
                    </Text>
                  </View>
                ) : null}
              </Pressable>
            }
          >
            <FlatList
              data={filteredContacts}
              keyExtractor={(item) => item.fingerprint}
              keyboardShouldPersistTaps="handled"
              onScrollBeginDrag={() => contactSearchRef.current?.blur()}
              contentContainerStyle={
                filteredContacts.length === 0
                  ? [
                      styles.emptyList,
                      {
                        paddingBottom: contactSearchKbOpen
                          ? space.lg
                          : listBottomPad,
                      },
                    ]
                  : [
                      styles.listContent,
                      {
                        paddingBottom: contactSearchKbOpen
                          ? space.lg
                          : listBottomPad,
                      },
                    ]
              }
              ListEmptyComponent={
                <View style={styles.emptyBox}>
                  <Text style={styles.emptyTitle}>
                    {contactSearch.trim()
                      ? 'Aucun résultat'
                      : 'Aucun contact'}
                  </Text>
                  {!contactSearch.trim() ? (
                    <Text style={styles.emptySub}>
                      Les contacts acceptés de part et d’autre apparaissent ici.
                    </Text>
                  ) : null}
                </View>
              }
              renderItem={({ item: c }) => (
                <TgChatRow
                  variant="card"
                  title={c.title}
                  preview="Ami · chiffré"
                  timeLabel=""
                  seed={c.seed}
                  onPress={() => {
                    contactSearchRef.current?.blur();
                    setView({
                      name: 'detail',
                      conversationId: c.conversationId,
                    });
                  }}
                  onMessagePress={() => {
                    contactSearchRef.current?.blur();
                    setView({
                      name: 'detail',
                      conversationId: c.conversationId,
                    });
                  }}
                  onCallPress={
                    c.canCall
                      ? () => {
                          contactSearchRef.current?.blur();
                          setCallTarget({
                            conversationId: c.conversationId,
                            peerFingerprint: c.fingerprint,
                            displayName: c.title,
                            seed: c.seed,
                          });
                        }
                      : undefined
                  }
                />
              )}
            />
          </SecureSearchBar>
          {!contactSearchKbOpen ? (
            <TgFab
              Icon={UserPlus}
              accessibilityLabel="Ajouter un contact"
              onPress={() => setView({ name: 'add-contact' })}
            />
          ) : null}
        </View>
      ) : null}

      {tab === 'calls' ? (
        <CallsScreen
          contacts={callContacts}
          onContactPress={setCallTarget}
          onScanQr={openQrHub}
          bottomInset={tabContentBottomPad}
        />
      ) : null}

      {tab === 'vault' ? (
        <View style={styles.flex}>
          <MediaVaultScreen
            vaultBackend={vaultBackend}
            contentBottomPad={tabContentBottomPad}
          />
        </View>
      ) : null}

      {tab === 'profile' ? (
        <View style={styles.flex}>
          <ProfileScreen
            identity={identity}
            contentBottomPad={tabContentBottomPad}
            onOpenQr={openQrHub}
            onOpenSettings={() => setView({ name: 'settings' })}
            onOpenAliasSettings={() => setView({ name: 'alias-settings' })}
            onOpenSecurityProtocols={() =>
              setView({ name: 'security-protocols' })
            }
            onOpenSecurityDeepAnalysis={() =>
              setView({ name: 'security-deep-analysis' })
            }
            onOpenProtocol={(protocolId) =>
              setView({ name: 'protocol-detail', protocolId })
            }
            onOpenDefense={(featureId) =>
              setView({ name: 'defense-detail', featureId })
            }
            onLock={onSessionLocked}
          />
        </View>
      ) : null}

      <TgTabBar
        active={tab}
        onChange={setTab}
        chatsBadge={unreadTotal}
        contactsBadge={pendingIncomingCount}
      />

      <OxModal
        visible={fabMenu}
        title="Nouvelle discussion"
        message="Invitation sécurisée — zéro SMS, 100 % data."
        onClose={() => setFabMenu(false)}
        secondaryLabel="Fermer"
      >
        <OxButton
          label="Créer une invitation"
          onPress={() => {
            setFabMenu(false);
            setView({ name: 'create' });
          }}
        />
        <OxButton
          label="Mon QR"
          variant="secondary"
          onPress={() => {
            setFabMenu(false);
            openQrHub();
          }}
        />
      </OxModal>

      <OxModal
        visible={callTarget != null}
        title={callTarget ? `Appeler ${callTarget.displayName} ?` : ''}
        message="Appel audio chiffré"
        onClose={() => setCallTarget(null)}
        primaryLabel="Appeler"
        onPrimary={() => {
          if (!callTarget) {
            return;
          }
          const target = callTarget;
          setCallTarget(null);
          startOutgoingCall(target);
        }}
      />
    </View>
  );
}

function formatChatTime(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' });
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bgPrimary,
  },
  flex: {
    flex: 1,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.md,
    backgroundColor: colors.bgPrimary,
  },
  centerPad: {
    flex: 1,
    justifyContent: 'center',
    padding: space.xl,
    gap: space.md,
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
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  brand: {
    color: colors.text,
    fontSize: typography.size.xl,
    fontFamily: typography.fontFamilyHeavy,
    letterSpacing: -0.4,
  },
  searchPad: {
    paddingHorizontal: space.lg,
    paddingTop: space.xl,
    paddingBottom: space.md,
  },
  requestsShortcut: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.searchTrack,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  requestsBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  requestsBadgeText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontFamily: typography.fontFamilyBold,
  },
  toast: {
    color: colors.primary,
    fontSize: typography.meta,
    fontFamily: typography.fontFamilyMedium,
    paddingHorizontal: space.lg,
    paddingBottom: space.sm,
  },
  listContent: {
    paddingTop: space.xs,
  },
  emptyList: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: space.xl,
  },
  emptyBox: {
    alignItems: 'center',
    gap: space.sm,
  },
  emptyTitle: {
    color: colors.text,
    fontSize: typography.body,
    fontFamily: typography.fontFamilySemi,
  },
  emptySub: {
    color: colors.textMuted,
    fontSize: typography.meta,
    fontFamily: typography.fontFamily,
    textAlign: 'center',
  },
  tabPad: {
    flex: 1,
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    gap: space.md,
  },
});
