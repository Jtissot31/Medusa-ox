/**
 * Ajouter un contact par alias anonyme + demandes en attente.
 * Refuse / Ignorer = purge locale silencieuse (aucun signal réseau).
 */
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Check,
  Inbox,
  PenLine,
  RefreshCw,
  UserPlus,
  X,
} from '../components/icons/lucide';
import { TgSearchBar } from '../components/shell';

import {
  OxHeader,
  OxScreen,
  OxText,
} from '../components/ui';
import type { IdentityKeypair } from '../crypto/keygen';
import { colors, radius, space, typography } from '../constants/theme';
import {
  ensureRelaySubscribed,
  getRelayClient,
} from '../network';
import {
  acceptPendingContactRequest,
  getAliasProfile,
  ignorePendingContactRequest,
  listPendingIncomingRequests,
  listPendingOutgoingRequests,
  regenerateAlias,
  refreshAliasMailboxSubscription,
  sendContactRequestByAlias,
  setCustomAlias,
  subscribeAlias,
  subscribeContactRequests,
  warmContactService,
  type AliasProfile,
  type PendingContactRequest,
} from '../services/contactService';
import { syncIncomingFriendsToContactRequests } from '../friends/inbound';
import { warmFriends } from '../friends/store';

type AddContactScreenProps = {
  identity: IdentityKeypair;
  onBack: () => void;
  onAccepted?: (conversationId: string) => void;
};

export function AddContactScreen({
  identity,
  onBack,
  onAccepted,
}: AddContactScreenProps) {
  const insets = useSafeAreaInsets();
  const [profile, setProfile] = useState<AliasProfile | null>(null);
  const [incoming, setIncoming] = useState<PendingContactRequest[]>([]);
  const [outgoing, setOutgoing] = useState<PendingContactRequest[]>([]);
  const [aliasDraft, setAliasDraft] = useState('');
  const [customDraft, setCustomDraft] = useState('');
  const [renameOpen, setRenameOpen] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    const [p, inc, out] = await Promise.all([
      getAliasProfile(),
      listPendingIncomingRequests(),
      listPendingOutgoingRequests(),
    ]);
    setProfile(p);
    setIncoming(inc);
    setOutgoing(out);
    return { incoming: inc, outgoing: out };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      try {
        await warmContactService();
        await warmFriends();
        await syncIncomingFriendsToContactRequests();
        if (!cancelled) {
          await reload();
        }
        try {
          await ensureRelaySubscribed(identity);
        } catch {
          /* send path surfaces errors */
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();
    const unsubAlias = subscribeAlias((p) => {
      if (!cancelled) {
        setProfile(p);
      }
    });
    const unsubReq = subscribeContactRequests(() => {
      if (!cancelled) {
        void reload();
      }
    });
    return () => {
      cancelled = true;
      unsubAlias();
      unsubReq();
    };
  }, [identity, reload]);

  const onRefreshPending = async () => {
    if (refreshing || busy) {
      return;
    }
    setRefreshing(true);
    setStatus(null);
    try {
      await ensureRelaySubscribed(identity);
      await refreshAliasMailboxSubscription();
      await warmFriends();
      // Heal UI if OXFRIEND arrived earlier but mirror into Demandes failed.
      await syncIncomingFriendsToContactRequests();
      const client = getRelayClient();
      const state = client.getState();
      if (state === 'connected' || state === 'subscribed') {
        client.refreshMailbox();
      }
      // Leave a beat for relay drain → ingest → contactService notify.
      await new Promise((r) => setTimeout(r, 900));
      // Second sync after drain in case a request just landed.
      await syncIncomingFriendsToContactRequests();
      const { incoming: inc } = await reload();
      if (inc.length === 0) {
        setStatus(
          'Aucune demande en attente. Vérifiez que l’autre appareil et ce navigateur utilisent le même relais (npm run relay:start).',
        );
      } else {
        setStatus(
          inc.length === 1
            ? '1 demande en attente.'
            : `${inc.length} demandes en attente.`,
        );
      }
    } catch (e) {
      setStatus(
        e instanceof Error
          ? e.message
          : 'Impossible d’actualiser. Vérifiez la connexion au relais.',
      );
    } finally {
      setRefreshing(false);
    }
  };

  const onSend = async () => {
    setBusy(true);
    setStatus(null);
    try {
      await ensureRelaySubscribed(identity);
      await sendContactRequestByAlias(identity, aliasDraft);
      setAliasDraft('');
      setStatus('Demande envoyée. Aucune confirmation en cas de refus.');
      await reload();
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const onAccept = async (id: string) => {
    setBusy(true);
    setStatus(null);
    try {
      await ensureRelaySubscribed(identity);
      const { conversationId } = await acceptPendingContactRequest(
        identity,
        id,
      );
      setStatus('Contact accepté — canal chiffré prêt.');
      await reload();
      onAccepted?.(conversationId);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const onIgnore = async (id: string) => {
    setBusy(true);
    setStatus(null);
    try {
      // Silent purge — no network reply to sender.
      await ignorePendingContactRequest(id);
      await reload();
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const onRegenerate = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const next = await regenerateAlias();
      setStatus(
        `Nouvel alias ${next.alias} — l’ancien n’est plus joignable.`,
      );
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const onSaveCustom = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const next = await setCustomAlias(customDraft);
      setCustomDraft('');
      setRenameOpen(false);
      setStatus(`Alias enregistré · ${next.alias}`);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const locked = busy || refreshing;

  if (loading) {
    return (
      <OxScreen>
        <OxHeader title="Ajouter un contact" onBack={onBack} />
        <ActivityIndicator color={colors.primary} />
      </OxScreen>
    );
  }

  return (
    <OxScreen>
      <OxHeader title="Ajouter un contact" onBack={onBack} />
      <ScrollView
        contentContainerStyle={{
          paddingBottom: insets.bottom + space.xl,
          gap: space.xxl,
        }}
        keyboardShouldPersistTaps="handled"
      >
        {/* —— Mon alias —— */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>Mon alias</Text>
          <View style={styles.aliasRow}>
            <Text style={styles.aliasValue} selectable numberOfLines={1}>
              {profile?.alias ?? '—'}
            </Text>
            <View style={styles.iconRow}>
              <Pressable
                style={({ pressed }) => [
                  styles.iconBtn,
                  pressed && styles.pressed,
                  locked && styles.disabled,
                ]}
                disabled={locked}
                onPress={() => void onRegenerate()}
                accessibilityRole="button"
                accessibilityLabel="Régénérer l’alias"
                hitSlop={6}
              >
                <RefreshCw
                  size={18}
                  strokeWidth={2}
                  color={colors.primary}
                />
              </Pressable>
              <Pressable
                style={({ pressed }) => [
                  styles.iconBtn,
                  renameOpen && styles.iconBtnActive,
                  pressed && styles.pressed,
                  locked && styles.disabled,
                ]}
                disabled={locked}
                onPress={() => setRenameOpen((v) => !v)}
                accessibilityRole="button"
                accessibilityLabel={
                  renameOpen
                    ? 'Fermer le renommage'
                    : 'Personnaliser l’alias'
                }
                hitSlop={6}
              >
                <PenLine
                  size={18}
                  strokeWidth={2}
                  color={
                    renameOpen ? colors.primary : colors.textSecondary
                  }
                />
              </Pressable>
            </View>
          </View>
          <OxText variant="caption" muted>
            Le relais ne voit que l’empreinte aveugle.
          </OxText>

          {renameOpen ? (
            <View style={styles.renameRow}>
              <TextInput
                style={styles.renameInput}
                value={customDraft}
                onChangeText={setCustomDraft}
                placeholder="@MonAlias"
                placeholderTextColor={colors.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                autoFocus
              />
              <Pressable
                style={({ pressed }) => [
                  styles.iconBtn,
                  styles.iconBtnPrimary,
                  pressed && styles.pressed,
                  (busy || !customDraft.trim()) && styles.disabled,
                ]}
                disabled={busy || !customDraft.trim()}
                onPress={() => void onSaveCustom()}
                accessibilityRole="button"
                accessibilityLabel="Enregistrer l’alias"
                hitSlop={6}
              >
                <Check size={18} strokeWidth={2.25} color={colors.bgPrimary} />
              </Pressable>
            </View>
          ) : null}
        </View>

        {/* —— Ajouter —— */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>Ajouter</Text>
          <TgSearchBar
            value={aliasDraft}
            onChangeText={setAliasDraft}
            placeholder="Rechercher par alias"
          />
          <Pressable
            style={({ pressed }) => [
              styles.primaryCta,
              pressed && styles.pressed,
              (locked || !aliasDraft.trim()) && styles.disabled,
            ]}
            disabled={locked || !aliasDraft.trim()}
            onPress={() => void onSend()}
            accessibilityRole="button"
            accessibilityLabel="Envoyer une demande"
          >
            {busy ? (
              <ActivityIndicator color={colors.bgPrimary} />
            ) : (
              <>
                <UserPlus
                  size={18}
                  strokeWidth={2.25}
                  color={colors.bgPrimary}
                />
                <Text style={styles.primaryCtaLabel}>Envoyer</Text>
              </>
            )}
          </Pressable>
          {outgoing.length > 0 ? (
            <OxText variant="caption" muted>
              {outgoing.length} demande(s) envoyée(s) — en attente (sans
              confirmation de refus).
            </OxText>
          ) : null}
        </View>

        {/* —— Demandes —— */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <View style={styles.sectionTitleRow}>
              <Inbox size={16} strokeWidth={2} color={colors.textMuted} />
              <Text style={styles.sectionLabel}>Demandes</Text>
            </View>
            <Pressable
              style={({ pressed }) => [
                styles.iconBtn,
                pressed && styles.pressed,
                locked && styles.disabled,
              ]}
              disabled={locked}
              onPress={() => void onRefreshPending()}
              accessibilityRole="button"
              accessibilityLabel="Actualiser les demandes"
              hitSlop={6}
            >
              {refreshing ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <RefreshCw
                  size={18}
                  strokeWidth={2}
                  color={colors.textSecondary}
                />
              )}
            </Pressable>
          </View>

          {incoming.length === 0 ? (
            <Text style={styles.empty}>Aucune demande pour l’instant.</Text>
          ) : (
            incoming.map((req) => (
              <View key={req.id} style={styles.requestCard}>
                <View style={styles.requestMeta}>
                  <Text style={styles.requestAlias}>{req.peerAlias}</Text>
                  <OxText variant="caption" muted>
                    {req.source === 'friend'
                      ? 'Demande via QR · handshake requis'
                      : 'Demande de contact · handshake requis'}
                  </OxText>
                </View>
                <View style={styles.actions}>
                  <Pressable
                    style={({ pressed }) => [
                      styles.actionBtn,
                      styles.actionAccept,
                      pressed && styles.pressed,
                      locked && styles.disabled,
                    ]}
                    disabled={locked}
                    onPress={() => void onAccept(req.id)}
                    accessibilityRole="button"
                    accessibilityLabel={`Accepter ${req.peerAlias}`}
                  >
                    <Check
                      size={16}
                      strokeWidth={2.25}
                      color={colors.bgPrimary}
                    />
                    <Text style={styles.actionAcceptLabel}>Accepter</Text>
                  </Pressable>
                  <Pressable
                    style={({ pressed }) => [
                      styles.actionBtn,
                      styles.actionIgnore,
                      pressed && styles.pressed,
                      locked && styles.disabled,
                    ]}
                    disabled={locked}
                    onPress={() => void onIgnore(req.id)}
                    accessibilityRole="button"
                    accessibilityLabel={`Ignorer ${req.peerAlias}`}
                  >
                    <X
                      size={16}
                      strokeWidth={2}
                      color={colors.textMuted}
                    />
                    <Text style={styles.actionIgnoreLabel}>Ignorer</Text>
                  </Pressable>
                </View>
              </View>
            ))
          )}
        </View>

        {status ? (
          <Pressable onPress={() => setStatus(null)}>
            <Text style={styles.status}>{status}</Text>
          </Pressable>
        ) : null}
      </ScrollView>
    </OxScreen>
  );
}

const HIT = 40;

const styles = StyleSheet.create({
  section: {
    gap: space.md,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  sectionLabel: {
    color: colors.textMuted,
    fontSize: typography.meta,
    fontFamily: typography.fontFamilySemi,
    letterSpacing: 0.4,
    textTransform: 'uppercase',
  },
  aliasRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  aliasValue: {
    flex: 1,
    color: colors.primary,
    fontSize: typography.title,
    fontFamily: typography.fontFamilyBold,
    letterSpacing: -0.3,
  },
  iconRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  iconBtn: {
    width: HIT,
    height: HIT,
    borderRadius: radius.button,
    backgroundColor: colors.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBtnActive: {
    backgroundColor: colors.primaryMuted,
  },
  iconBtnPrimary: {
    backgroundColor: colors.primary,
  },
  renameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  renameInput: {
    flex: 1,
    color: colors.text,
    fontSize: typography.caption,
    fontFamily: typography.fontFamily,
    backgroundColor: colors.searchTrack,
    borderRadius: radius.input,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    paddingHorizontal: space.md,
    paddingVertical: space.sm + 2,
    minHeight: HIT,
  },
  primaryCta: {
    minHeight: 48,
    borderRadius: radius.button,
    backgroundColor: colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    paddingHorizontal: space.lg,
  },
  primaryCtaLabel: {
    color: colors.bgPrimary,
    fontSize: typography.caption,
    fontFamily: typography.fontFamilyBold,
  },
  empty: {
    color: colors.textMuted,
    fontSize: typography.caption,
    fontFamily: typography.fontFamily,
  },
  requestCard: {
    gap: space.md,
    paddingVertical: space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSubtle,
  },
  requestMeta: {
    gap: 2,
  },
  requestAlias: {
    color: colors.text,
    fontSize: 17,
    fontFamily: typography.fontFamilySemi,
  },
  actions: {
    flexDirection: 'row',
    gap: space.sm,
    flexWrap: 'wrap',
  },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 40,
    paddingHorizontal: space.md,
    borderRadius: radius.button,
  },
  actionAccept: {
    backgroundColor: colors.primary,
  },
  actionAcceptLabel: {
    color: colors.bgPrimary,
    fontSize: typography.caption,
    fontFamily: typography.fontFamilySemi,
  },
  actionIgnore: {
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: colors.border,
  },
  actionIgnoreLabel: {
    color: colors.textMuted,
    fontSize: typography.caption,
    fontFamily: typography.fontFamilyMedium,
  },
  status: {
    color: colors.textSecondary,
    fontSize: typography.caption,
    fontFamily: typography.fontFamily,
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.72,
  },
  disabled: {
    opacity: 0.45,
  },
});
