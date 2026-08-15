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
import {
  OxHeader,
  OxScreen,
  OxText,
} from '../components/ui';
import { SecureAliasField } from '../keyboard';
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
import { ingestRelayDeliveries } from '../services/relayIngest';

type AddContactScreenProps = {
  identity: IdentityKeypair;
  onBack: () => void;
  onAccepted?: (conversationId: string) => void;
};

function contactSendErrorFr(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (/vous-même/i.test(msg)) {
    return 'Vous ne pouvez pas vous ajouter vous-même.';
  }
  if (/invalide/i.test(msg) && /alias/i.test(msg)) {
    return 'Alias invalide. Saisissez les 6 chiffres (ex. OX-849-204).';
  }
  if (/introuvable/i.test(msg) && /alias/i.test(msg)) {
    return 'Alias introuvable.';
  }
  if (/paus|fantôme|ghost/i.test(msg)) {
    return 'Impossible d’envoyer la demande (mode fantôme / pause).';
  }
  if (
    /websocket|relais|réseau|network|fetch|timeout|délai|accusé|connect/i.test(
      msg,
    )
  ) {
    return msg;
  }
  return msg.trim() || 'Impossible d’envoyer la demande.';
}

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
  const [statusTone, setStatusTone] = useState<'ok' | 'err'>('ok');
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
        await warmContactService(identity);
        await warmFriends();
        await syncIncomingFriendsToContactRequests();
        if (!cancelled) {
          await reload();
        }
        try {
          await ensureRelaySubscribed(identity);
          await refreshAliasMailboxSubscription();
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
    const client = getRelayClient();
    const unsubRelay = client.subscribe((ev) => {
      if (ev.type === 'delivery') {
        void ingestRelayDeliveries(identity, ev.blobs).then(() => {
          if (!cancelled) {
            void reload();
          }
        });
      }
    });
    return () => {
      cancelled = true;
      unsubAlias();
      unsubReq();
      unsubRelay();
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
        setStatusTone('ok');
        setStatus(
          'Aucune demande en attente. Vérifiez que l’autre appareil et ce navigateur utilisent le même relais (npm run relay:start).',
        );
      } else {
        setStatusTone('ok');
        setStatus(
          inc.length === 1
            ? '1 demande en attente.'
            : `${inc.length} demandes en attente.`,
        );
      }
    } catch (e) {
      setStatusTone('err');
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
    if (busy || refreshing) {
      return;
    }
    const raw = aliasDraft.trim();
    if (!raw) {
      setStatusTone('err');
      setStatus('Saisissez un alias OX- (ex. OX-849-204).');
      return;
    }
    setBusy(true);
    setStatus(null);
    try {
      await ensureRelaySubscribed(identity);
      await refreshAliasMailboxSubscription();
      await sendContactRequestByAlias(identity, raw);
      setAliasDraft('');
      setStatusTone('ok');
      setStatus(
        'Demande envoyée. Si le destinataire est en ligne sur le même relais, elle apparaît sous Demandes.',
      );
      await reload();
    } catch (e) {
      setStatusTone('err');
      setStatus(contactSendErrorFr(e));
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
      setStatusTone('ok');
      setStatus('Contact accepté — canal chiffré prêt.');
      await reload();
      onAccepted?.(conversationId);
    } catch (e) {
      setStatusTone('err');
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
      setStatusTone('err');
      setStatus(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const onRegenerate = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const next = await regenerateAlias(identity);
      setStatusTone('ok');
      setStatus(
        `Nouvel alias ${next.alias} — l’ancien n’est plus joignable.`,
      );
    } catch (e) {
      setStatusTone('err');
      setStatus(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const onSaveCustom = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const next = await setCustomAlias(customDraft, identity);
      setCustomDraft('');
      setRenameOpen(false);
      setStatusTone('ok');
      setStatus(`Alias enregistré · ${next.alias}`);
    } catch (e) {
      setStatusTone('err');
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
            Illisible pour le relais — impossible à identifier, décrypter ou
            relier.
          </OxText>

          {renameOpen ? (
            <View style={styles.renameRow}>
              <TextInput
                style={styles.renameInput}
                value={customDraft}
                onChangeText={setCustomDraft}
                placeholder="OX-849-204"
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
          <SecureAliasField
            value={aliasDraft}
            onChangeText={(text) => {
              setAliasDraft(text);
              if (status) {
                setStatus(null);
              }
            }}
            placeholder="OX-849-204"
            disabled={locked}
            onSubmit={() => void onSend()}
            onCadenceLock={() => {
              setStatusTone('err');
              setStatus(
                'Saisie bloquée (cadence anormale). Réessayez plus lentement — votre coffre n’est pas effacé.',
              );
            }}
          />
          <Pressable
            style={({ pressed }) => [
              styles.primaryCta,
              pressed && styles.pressed,
              locked && styles.disabled,
            ]}
            disabled={locked}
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
          {status ? (
            <Pressable onPress={() => setStatus(null)}>
              <Text
                style={[
                  styles.status,
                  statusTone === 'err' ? styles.statusErr : styles.statusOk,
                ]}
              >
                {status}
              </Text>
            </Pressable>
          ) : null}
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
    fontSize: typography.caption,
    fontFamily: typography.fontFamily,
    textAlign: 'center',
  },
  statusOk: {
    color: colors.success,
  },
  statusErr: {
    color: colors.danger,
  },
  pressed: {
    opacity: 0.72,
  },
  disabled: {
    opacity: 0.45,
  },
});
