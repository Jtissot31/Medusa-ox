import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ViewStyle,
} from 'react-native';
import { FlatList } from 'react-native-gesture-handler';
import { useSharedValue } from 'react-native-reanimated';
import { Plus, QrCode, UserPlus } from '../components/icons/lucide';

import {
  ChatViewportRevealContext,
  remaskViewportReveal,
  type ChatViewportRevealContextValue,
} from '../components/chat';
import {
  TgChatHeader,
  TgComposer,
  TgDatePill,
  TgMessageBubble,
  type TgComposerHandle,
} from '../components/shell';
import {
  OxButton,
  OxChip,
  OxModal,
  OxText,
} from '../components/ui';
import {
  clipboardGuardHandlers,
  noSelectTextStyle,
} from '../security/clipboardGuard';
import {
  getConversationRepository,
  normalizeDisplayName,
  otherMembers,
  resolveConversationTitle,
  type Conversation,
  type SenderKeyRecord,
} from '../conversations';
import { type IdentityKeypair } from '../crypto';
import {
  acceptFriendRequest,
  getCachedFriendStatus,
  refuseFriendRequest,
  sendFriendRequest,
  subscribeFriends,
  warmFriends,
  type FriendRelationStatus,
} from '../friends';
import {
  getMessageRepository,
  markConversationMessagesRead,
  onEphemeralTick,
  secondsUntilErase,
  setConversationEphemeralTimer,
  type ChatMessage,
} from '../messages';
import {
  blockPeer,
  isBlockedCached,
  listBlockedPeers,
  REPORT_REASONS,
  reportReasonLabelFr,
  subscribeBlocklist,
  submitModerationReport,
  type ReportReason,
} from '../moderation';
import {
  connectionLabelFr,
  encryptionLabelFr,
  headerStatusSubtitleFr,
  ensureCircuitAndConnect,
  getRelayClient,
  sendConversationMessage,
  subscribeIngestFailures,
  type RelayConnectionState,
} from '../network';
import { ingestLiveCallSignal, ingestRelayDeliveries } from '../services';
import { colors, radius, space, typography } from '../constants/theme';
import { messageBodyForDisplay } from '../vault';

type ConversationDetailScreenProps = {
  conversationId: string;
  identity: IdentityKeypair;
  onBack: () => void;
  onScanPeer: () => void;
  onAddMember: () => void;
  onStartCall?: () => void;
};

const EPHEMERAL_PRESETS: Array<{ label: string; sec: number | null }> = [
  { label: 'Off', sec: null },
  { label: '10s', sec: 10 },
  { label: '30s', sec: 30 },
  { label: '60s', sec: 60 },
];

type TimelineItem =
  | { type: 'date'; key: string; label: string }
  | { type: 'message'; key: string; message: ChatMessage };

const NEAR_BOTTOM_THRESHOLD = 100;

function sendErrorFr(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (/handshake requis/i.test(msg)) {
    return 'Handshake requis — le contact doit accepter la demande avant de discuter.';
  }
  if (/aucun correspondant|échange de clés/i.test(msg)) {
    return 'Aucun correspondant — finalisez l’échange de clés.';
  }
  if (/désynchron|nouvel alias|coffre réinitialisé|session pq/i.test(msg)) {
    return msg;
  }
  if (
    /websocket|relais|réseau|network|fetch|timeout|délai|accusé|connect/i.test(
      msg,
    )
  ) {
    return msg;
  }
  return msg.trim() || 'Impossible d’envoyer le message.';
}

export function ConversationDetailScreen({
  conversationId,
  identity,
  onBack,
  onScanPeer,
  onAddMember,
  onStartCall,
}: ConversationDetailScreenProps) {
  const myFingerprint = identity.fingerprint;
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [senderKeys, setSenderKeys] = useState<SenderKeyRecord[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [relayState, setRelayState] = useState<RelayConnectionState>('disconnected');
  const [sending, setSending] = useState(false);
  const [draft, setDraft] = useState('');
  const [now, setNow] = useState(Date.now());

  const listRef = useRef<FlatList<TimelineItem>>(null);
  const composerRef = useRef<TgComposerHandle>(null);
  const nearBottomRef = useRef(true);
  const initialScrollDoneRef = useRef(false);
  const lastScrollYRef = useRef(0);

  /** Per-row hold-to-reveal; remask on scroll / global cancel. */
  const revealProgress = useSharedValue(0);
  const revealedMessageId = useSharedValue('');

  const viewportReveal = useMemo<ChatViewportRevealContextValue>(
    () => ({
      revealedMessageId,
      revealProgress,
    }),
    [revealedMessageId, revealProgress],
  );

  const [menuOpen, setMenuOpen] = useState(false);
  const [timerModal, setTimerModal] = useState(false);
  const [renameModal, setRenameModal] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [renameBusy, setRenameBusy] = useState(false);
  const [blockTarget, setBlockTarget] = useState<string | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState<ReportReason>('harassment');
  const [reportBusy, setReportBusy] = useState(false);
  const [blockVersion, setBlockVersion] = useState(0);
  const [friendVersion, setFriendVersion] = useState(0);
  const [friendBusy, setFriendBusy] = useState(false);

  const reload = useCallback(async () => {
    const repo = getConversationRepository();
    const msgRepo = getMessageRepository();
    const conv = await repo.getConversation(conversationId);
    setConversation(conv);
    if (conv?.kind === 'group') {
      setSenderKeys(await repo.listSenderKeys(conversationId));
    } else {
      setSenderKeys([]);
    }
    setMessages(await msgRepo.listMessages(conversationId));
  }, [conversationId]);

  const scrollToBottom = useCallback((animated = true) => {
    listRef.current?.scrollToEnd({ animated });
  }, []);

  const dismissSecureKeyboard = useCallback(() => {
    composerRef.current?.dismissKeyboard();
  }, []);

  const onListScrollBeginDrag = useCallback(() => {
    remaskViewportReveal(revealProgress, revealedMessageId);
    dismissSecureKeyboard();
  }, [dismissSecureKeyboard, revealProgress, revealedMessageId]);

  /**
   * Best-effort RAM hygiene for the chat viewport.
   * JS/Hermes strings (draft, ChatMessage.body) cannot be securely wiped from GC —
   * we still clear React state and remask reveal so copies stop being reachable from UI.
   */
  const purgeSensitiveUiState = useCallback(() => {
    setDraft('');
    remaskViewportReveal(revealProgress, revealedMessageId);
    setMessages([]);
    dismissSecureKeyboard();
  }, [dismissSecureKeyboard, revealProgress, revealedMessageId]);

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, layoutMeasurement, contentSize } = event.nativeEvent;
      const y = contentOffset.y;
      // Dragging toward older messages (contentOffset decreases) → free screen space.
      if (y < lastScrollYRef.current - 6) {
        dismissSecureKeyboard();
      }
      lastScrollYRef.current = y;
      const distanceFromBottom =
        contentSize.height - layoutMeasurement.height - y;
      nearBottomRef.current = distanceFromBottom <= NEAR_BOTTOM_THRESHOLD;
    },
    [dismissSecureKeyboard],
  );

  const handleContentSizeChange = useCallback(() => {
    if (nearBottomRef.current) {
      scrollToBottom(true);
    }
  }, [scrollToBottom]);

  useEffect(() => {
    void ensureCircuitAndConnect(identity).catch(() => {
      /* état relais affiché dans la bannière */
    });
  }, [identity]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    void listBlockedPeers();
    return subscribeBlocklist(() => setBlockVersion((v) => v + 1));
  }, []);

  useEffect(() => {
    void warmFriends();
    return subscribeFriends(() => setFriendVersion((v) => v + 1));
  }, []);

  const visibleMessages = useMemo(
    () => messages.filter((m) => !isBlockedCached(m.senderFingerprint)),
    [messages, blockVersion],
  );

  const timeline = useMemo(
    () => buildTimeline(visibleMessages),
    [visibleMessages],
  );

  useEffect(() => {
    initialScrollDoneRef.current = false;
    nearBottomRef.current = true;
  }, [conversationId]);

  useEffect(() => {
    if (timeline.length === 0) {
      return;
    }
    if (!initialScrollDoneRef.current) {
      initialScrollDoneRef.current = true;
      scrollToBottom(false);
      return;
    }
    if (nearBottomRef.current) {
      scrollToBottom(true);
    }
  }, [timeline.length, scrollToBottom]);

  useEffect(() => {
    const client = getRelayClient();
    return client.subscribe((ev) => {
      if (ev.type === 'state') {
        setRelayState(ev.state);
      }
      if (ev.type === 'delivery' && identity) {
        void (async () => {
          await ingestRelayDeliveries(identity, ev.blobs);
          await reload();
          await markConversationMessagesRead(conversationId);
          await reload();
        })();
      }
      if (ev.type === 'call_signal' && identity) {
        ingestLiveCallSignal(identity, ev);
      }
      if (ev.type === 'forward_ack') {
        if (__DEV__) {
          console.log(`Oignon OK · ${ev.hops.join(' → ')}`);
        }
      }
      if (ev.type === 'error' && __DEV__) {
        console.warn('[relay]', ev.message);
      }
    });
  }, [identity, conversationId, reload]);

  useEffect(() => {
    return subscribeIngestFailures((failure) => {
      if (
        failure.conversationId &&
        failure.conversationId !== conversationId
      ) {
        return;
      }
      setStatus(failure.messageFr);
    });
  }, [conversationId]);

  useEffect(() => {
    if (!identity) {
      return;
    }
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'background' || next === 'inactive') {
        purgeSensitiveUiState();
        return;
      }
      if (next !== 'active') {
        return;
      }
      void reload();
      void ensureCircuitAndConnect(identity).catch(() => {
        /* relay listener surfaces errors */
      });
      const client = getRelayClient();
      const state = client.getState();
      if (state === 'disconnected' || state === 'error') {
        client.connect(identity.fingerprint);
      } else if (state === 'connected' || state === 'subscribed') {
        client.refreshMailbox();
      }
    });
    return () => sub.remove();
  }, [identity, purgeSensitiveUiState, reload]);

  useEffect(() => {
    return () => {
      purgeSensitiveUiState();
    };
  }, [purgeSensitiveUiState]);

  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 500);
    const unsub = onEphemeralTick(() => {
      void reload();
    });
    return () => {
      clearInterval(tick);
      unsub();
    };
  }, [reload]);

  useEffect(() => {
    if (!conversation) {
      return;
    }
    void markConversationMessagesRead(conversationId).then(() => reload());
  }, [conversation?.id, conversationId, reload]);

  const onSend = async () => {
    if (!draft.trim()) {
      return;
    }
    setSending(true);
    setStatus(null);
    try {
      const { hops } = await sendConversationMessage(
        identity,
        conversationId,
        draft.trim(),
      );
      setDraft('');
      if (__DEV__) {
        console.log(`Envoyé via ${hops.join(' → ')}`);
      }
      nearBottomRef.current = true;
      await reload();
      scrollToBottom(true);
    } catch (e) {
      if (__DEV__) {
        console.warn('[send]', e);
      }
      setStatus(sendErrorFr(e));
    } finally {
      setSending(false);
    }
  };

  const onSetTimer = async (sec: number | null) => {
    await setConversationEphemeralTimer(conversationId, sec);
    await reload();
    setTimerModal(false);
    setStatus(
      sec == null
        ? 'Éphémère désactivé'
        : `Éphémère · suppression ${sec}s après lecture`,
    );
  };

  const confirmBlock = async () => {
    if (!blockTarget || !conversation) {
      return;
    }
    await blockPeer(blockTarget);
    setStatus(`Bloqué localement · ${title}`);
    setBlockTarget(null);
    setBlockVersion((v) => v + 1);
  };

  const openRename = () => {
    if (!conversation || conversation.kind !== 'dm') {
      return;
    }
    setRenameDraft(resolveConversationTitle(conversation, myFingerprint));
    setRenameModal(true);
  };

  const confirmRename = async () => {
    const repo = getConversationRepository();
    const next = normalizeDisplayName(renameDraft);
    if (!next) {
      setStatus('Nom invalide (1–64 caractères).');
      return;
    }
    setRenameBusy(true);
    try {
      await repo.setDisplayName(conversationId, next);
      await reload();
      setRenameModal(false);
      setStatus(`Renommé · ${next}`);
    } catch (e) {
      if (__DEV__) {
        console.warn('[rename]', e);
      }
    } finally {
      setRenameBusy(false);
    }
  };

  const confirmReport = async () => {
    if (!reportOpen || !identity || !conversation) {
      return;
    }
    const peer = otherMembers(conversation, identity.fingerprint)[0];
    if (!peer) {
      return;
    }
    setReportBusy(true);
    const res = await submitModerationReport({
      reporterFingerprint: identity.fingerprint,
      reportedFingerprint: peer.fingerprint,
      conversationId: conversation.id,
      messageId: `conv_${conversation.id}`,
      messageBody: '(signalement contact / conversation)',
      messageCreatedAt: Date.now(),
      reason: reportReason,
    });
    setReportBusy(false);
    setReportOpen(false);
    setStatus(
      res.ok
        ? `Signalement ${res.reportId} (${res.mode === 'relay' ? 'relais' : 'stub local'})`
        : res.error,
    );
  };

  if (!conversation) {
    return (
      <View style={styles.root}>
        <TgChatHeader
          title="Conversation"
          subtitle="Chargement…"
          onBack={onBack}
        />
        <View style={styles.loading}>
          <OxText variant="caption">Chargement…</OxText>
        </View>
      </View>
    );
  }

  const peers = otherMembers(conversation, myFingerprint);
  const peerFingerprint = peers[0]?.fingerprint ?? null;
  const friendStatus: FriendRelationStatus =
    conversation.kind === 'dm' && peerFingerprint
      ? getCachedFriendStatus(peerFingerprint)
      : 'none';
  const canSend =
    conversation.kind === 'group'
      ? peers.length > 0
      : peers.length > 0 && friendStatus === 'friends';
  // Re-render when friendship map changes.
  void friendVersion;

  const title = resolveConversationTitle(conversation, myFingerprint);
  const subtitle =
    conversation.kind === 'dm'
      ? peers.length === 0
        ? 'en attente de clé'
        : friendStatus === 'friends'
          ? `Ami · ${headerStatusSubtitleFr(relayState, canSend)}`
          : headerStatusSubtitleFr(relayState, canSend)
      : `${conversation.members.length} membres`;

  const onFriendAction = async (action: 'request' | 'accept' | 'refuse') => {
    setFriendBusy(true);
    setStatus(null);
    try {
      if (action === 'request') {
        await sendFriendRequest(identity, conversationId);
        setStatus('Demande d’ami envoyée.');
      } else if (action === 'accept') {
        await acceptFriendRequest(identity, conversationId);
        setStatus('Demande acceptée — vous êtes amis.');
      } else {
        await refuseFriendRequest(identity, conversationId);
        setStatus('Demande refusée.');
      }
      await reload();
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e));
    } finally {
      setFriendBusy(false);
    }
  };

  return (
    <View
      style={[
        styles.root,
        Platform.OS === 'web' ? (webNoSelectStyle as ViewStyle) : null,
      ]}
      {...clipboardGuardHandlers()}
    >
      <TgChatHeader
        title={title}
        subtitle={subtitle}
        seed={conversation.id}
        onBack={onBack}
        onMenu={() => setMenuOpen(true)}
        onTitlePress={conversation.kind === 'dm' ? openRename : undefined}
        onCall={
          conversation.kind === 'dm' &&
          peers.length > 0 &&
          friendStatus === 'friends' &&
          onStartCall
            ? onStartCall
            : undefined
        }
      />

      {conversation.kind === 'dm' && peers.length === 0 ? (
        <Pressable style={styles.actionBanner} onPress={onScanPeer}>
          <QrCode size={18} strokeWidth={2} color={colors.primary} />
          <Text style={styles.actionBannerText}>
            Finaliser l’échange de clés (scanner QR)
          </Text>
        </Pressable>
      ) : null}

      {conversation.kind === 'dm' && peers.length > 0 && friendStatus === 'none' ? (
        <Pressable
          style={styles.actionBanner}
          disabled={friendBusy}
          onPress={() => void onFriendAction('request')}
        >
          <UserPlus size={18} strokeWidth={2} color={colors.primary} />
          <Text style={styles.actionBannerText}>
            Envoyer une demande d’ami
          </Text>
        </Pressable>
      ) : null}

      {conversation.kind === 'dm' && friendStatus === 'outgoing' ? (
        <View style={styles.friendStatusBanner}>
          <Text style={styles.actionBannerText}>
            Demande d’ami envoyée — en attente de réponse
          </Text>
        </View>
      ) : null}

      {conversation.kind === 'dm' && friendStatus === 'incoming' ? (
        <View style={styles.friendIncomingBanner}>
          <Text style={styles.actionBannerText}>
            Demande d’ami reçue
          </Text>
          <View style={styles.friendActions}>
            <OxButton
              label="Accepter"
              variant="cyber"
              disabled={friendBusy}
              loading={friendBusy}
              onPress={() => void onFriendAction('accept')}
            />
            <OxButton
              label="Refuser"
              variant="ghost"
              disabled={friendBusy}
              onPress={() => void onFriendAction('refuse')}
            />
          </View>
        </View>
      ) : null}

      {conversation.kind === 'dm' && friendStatus === 'refused' ? (
        <Pressable
          style={styles.actionBanner}
          disabled={friendBusy}
          onPress={() => void onFriendAction('request')}
        >
          <UserPlus size={18} strokeWidth={2} color={colors.primary} />
          <Text style={styles.actionBannerText}>
            Renvoyer une demande d’ami
          </Text>
        </Pressable>
      ) : null}

      {conversation.kind === 'group' ? (
        <Pressable style={styles.actionBanner} onPress={onAddMember}>
          <Plus size={18} strokeWidth={2} color={colors.primary} />
          <Text style={styles.actionBannerText}>
            Ajouter un membre (scanner clé)
          </Text>
        </Pressable>
      ) : null}

      <ChatViewportRevealContext.Provider value={viewportReveal}>
        <FlatList
          ref={listRef}
          style={styles.flex}
          data={timeline}
          keyExtractor={(item) => item.key}
          contentContainerStyle={styles.timeline}
          onScroll={handleScroll}
          onScrollBeginDrag={onListScrollBeginDrag}
          scrollEventThrottle={16}
          onContentSizeChange={handleContentSizeChange}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          ListEmptyComponent={
            <Text
              selectable={false}
              style={[styles.emptyThread, noSelectTextStyle]}
            >
              Aucun message local.
            </Text>
          }
          renderItem={({ item }) => {
            if (item.type === 'date') {
              return <TgDatePill label={item.label} />;
            }
            const m = item.message;
            const mine = m.direction === 'outbound';
            const left = secondsUntilErase(m, now);
            return (
              <View style={styles.messageRow}>
                <TgMessageBubble
                  messageId={m.id}
                  body={messageBodyForDisplay(m.body)}
                  timeLabel={new Date(m.createdAt).toLocaleTimeString('fr-FR', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                  mine={mine}
                  deliveryStatus={mine ? m.deliveryStatus : null}
                  ephemeralLabel={left != null ? `${left}s` : null}
                />
              </View>
            );
          }}
        />
      </ChatViewportRevealContext.Provider>

      {status ? <Text style={styles.status}>{status}</Text> : null}
      {!canSend ? (
        <Text style={styles.hintBar}>
          {peers.length === 0
            ? 'Finalisez l’échange de clés pour envoyer.'
            : 'Acceptez la demande de contact pour discuter.'}
        </Text>
      ) : null}

      <TgComposer
        ref={composerRef}
        value={draft}
        onChangeText={setDraft}
        onSend={() => void onSend()}
        sending={sending}
        disabled={!canSend}
        placeholder="Message"
      />

      <OxModal
        visible={menuOpen}
        title="Conversation"
        message={`Connexion · ${connectionLabelFr(relayState)}\nChiffrement · ${encryptionLabelFr(canSend)}`}
        onClose={() => setMenuOpen(false)}
        secondaryLabel="Fermer"
      >
        <OxButton
          label="Messages éphémères"
          variant="secondary"
          onPress={() => {
            setMenuOpen(false);
            setTimerModal(true);
          }}
        />
        {conversation.kind === 'dm' ? (
          <OxButton
            label="Renommer"
            variant="secondary"
            onPress={() => {
              setMenuOpen(false);
              openRename();
            }}
          />
        ) : null}
        {peers.map((p) => (
          <OxButton
            key={p.fingerprint}
            label={`Bloquer ${title}`}
            variant="danger"
            onPress={() => {
              setMenuOpen(false);
              setBlockTarget(p.fingerprint);
            }}
          />
        ))}
        {peers.length > 0 ? (
          <OxButton
            label="Signaler"
            variant="danger"
            onPress={() => {
              setMenuOpen(false);
              setReportReason('harassment');
              setReportOpen(true);
            }}
          />
        ) : null}
        {conversation.kind === 'group' ? (
          <OxButton
            label="Ajouter un membre"
            onPress={() => {
              setMenuOpen(false);
              onAddMember();
            }}
          />
        ) : peers.length === 0 ? (
          <OxButton
            label="Scanner la clé du correspondant"
            onPress={() => {
              setMenuOpen(false);
              onScanPeer();
            }}
          />
        ) : null}
      </OxModal>

      <OxModal
        visible={timerModal}
        title="Messages éphémères"
        message="Minuteur canal — suppression locale après lecture."
        onClose={() => setTimerModal(false)}
      >
        <View style={styles.chipRow}>
          {EPHEMERAL_PRESETS.map((p) => (
            <OxChip
              key={p.label}
              label={p.label}
              selected={conversation.ephemeralTimerSec === p.sec}
              onPress={() => void onSetTimer(p.sec)}
            />
          ))}
        </View>
      </OxModal>

      <OxModal
        visible={renameModal}
        title="Renommer"
        message="Choisissez un surnom local pour ce contact."
        onClose={() => setRenameModal(false)}
        primaryLabel="Enregistrer"
        primaryLoading={renameBusy}
        onPrimary={() => void confirmRename()}
      >
        <TextInput
          style={styles.renameInput}
          value={renameDraft}
          onChangeText={setRenameDraft}
          placeholder="Nom du contact"
          placeholderTextColor={colors.textMuted}
          autoCapitalize="words"
          autoCorrect={false}
          maxLength={64}
          autoFocus
        />
      </OxModal>

      <OxModal
        visible={blockTarget != null}
        title="Bloquer ce contact ?"
        message={
          blockTarget
            ? `${title} sera ignoré localement (1-on-1 et groupes). Aucun envoi au serveur.`
            : undefined
        }
        onClose={() => setBlockTarget(null)}
        primaryLabel="Bloquer"
        primaryVariant="danger"
        onPrimary={() => void confirmBlock()}
      />

      <OxModal
        visible={reportOpen}
        title="Signaler"
        message={`Signaler ${title} auprès de la modération. Le serveur peut bannir la K_pub sans identité réelle.`}
        onClose={() => setReportOpen(false)}
        primaryLabel="Envoyer le signalement"
        primaryVariant="danger"
        primaryLoading={reportBusy}
        onPrimary={() => void confirmReport()}
      >
        <View style={styles.chipRow}>
          {REPORT_REASONS.map((r) => (
            <OxChip
              key={r}
              label={reportReasonLabelFr(r)}
              selected={reportReason === r}
              danger
              onPress={() => setReportReason(r)}
            />
          ))}
        </View>
      </OxModal>
    </View>
  );
}

function buildTimeline(messages: ChatMessage[]): TimelineItem[] {
  const items: TimelineItem[] = [];
  let lastDay = '';
  for (const message of messages) {
    const dayKey = dayKeyOf(message.createdAt);
    if (dayKey !== lastDay) {
      lastDay = dayKey;
      items.push({
        type: 'date',
        key: `d-${dayKey}`,
        label: formatDayLabel(message.createdAt),
      });
    }
    items.push({ type: 'message', key: message.id, message });
  }
  return items;
}

function dayKeyOf(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function formatDayLabel(ts: number): string {
  return new Date(ts).toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'long',
  });
}

/** RN Web CSS — not in ViewStyle typings on all RN versions. */
const webNoSelectStyle = { userSelect: 'none' as const };

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bgPrimary,
  },
  flex: {
    flex: 1,
  },
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: space.xl,
  },
  actionBanner: {
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    marginTop: space.sm,
    marginBottom: space.xs,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: colors.primaryMuted,
  },
  actionBannerText: {
    color: colors.primary,
    fontSize: typography.meta,
    fontFamily: typography.fontFamilyMedium,
  },
  friendStatusBanner: {
    alignSelf: 'center',
    marginTop: space.sm,
    marginBottom: space.xs,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bgElevated,
  },
  friendIncomingBanner: {
    alignSelf: 'stretch',
    marginHorizontal: space.lg,
    marginTop: space.sm,
    marginBottom: space.xs,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    gap: space.sm,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: colors.primaryMuted,
  },
  friendActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  timeline: {
    paddingVertical: space.md,
    paddingBottom: space.lg,
    // No gap: inter-row spacing lives in message padding so hit bands abut
    // (avoids presses between rows jumping to the neighbor below).
    flexGrow: 1,
  },
  messageRow: {
    width: '100%',
    alignSelf: 'stretch',
  },
  emptyThread: {
    color: colors.textMuted,
    textAlign: 'center',
    marginTop: space.xxl,
    fontFamily: typography.fontFamily,
    fontSize: typography.meta,
  },
  status: {
    color: colors.primary,
    fontSize: typography.micro,
    fontFamily: typography.fontFamily,
    paddingHorizontal: space.lg,
    paddingBottom: 4,
  },
  hintBar: {
    color: colors.textMuted,
    fontSize: typography.micro,
    textAlign: 'center',
    paddingBottom: 4,
    fontFamily: typography.fontFamily,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  renameInput: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.card,
    backgroundColor: colors.bgInput,
    color: colors.text,
    fontSize: typography.body,
    fontFamily: typography.fontFamily,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
});
