import { useCallback, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';

import { QrCodeView } from '../components/QrCodeView';
import {
  OxButton,
  OxCard,
  OxChip,
  OxHeader,
  OxModal,
  OxScreen,
  OxText,
} from '../components/ui';
import type { IdentityKeypair } from '../crypto/keygen';
import { useAndroidBackHandler } from '../hooks/useAndroidBackHandler';
import { createDmInvite, createGroupInvite, type CreatedInvite } from '../invites';
import { colors, radius, space, typography } from '../constants/theme';

type CreateInviteScreenProps = {
  identity: IdentityKeypair;
  onBack: () => void;
  onCreated: () => void;
};

type Mode = 'choose' | 'group-title' | 'result';

export function CreateInviteScreen({
  identity,
  onBack,
  onCreated,
}: CreateInviteScreenProps) {
  const [mode, setMode] = useState<Mode>('choose');
  const [groupTitle, setGroupTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedInvite | null>(null);
  const [ephemeralSec, setEphemeralSec] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [timerModal, setTimerModal] = useState(false);

  useAndroidBackHandler(() => {
    if (timerModal) {
      setTimerModal(false);
      return true;
    }
    if (mode === 'group-title') {
      setMode('choose');
      return true;
    }
    // 'choose' | 'result' → let hub pop to tabs
    return false;
  });

  const finish = useCallback(
    async (kind: 'dm' | 'group') => {
      setBusy(true);
      setError(null);
      try {
        const result =
          kind === 'dm'
            ? await createDmInvite(identity, ephemeralSec)
            : await createGroupInvite(identity, groupTitle, ephemeralSec);
        setCreated(result);
        setMode('result');
        onCreated();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(false);
      }
    },
    [ephemeralSec, groupTitle, identity, onCreated],
  );

  if (mode === 'result' && created) {
    return (
      <OxScreen>
        <OxHeader
          title={
            created.bundle.kind === 'dm'
              ? 'Invitation 1-on-1'
              : 'Invitation de groupe'
          }
          onBack={onBack}
        />
        <OxText variant="caption">Jeton · 64 caractères hex</OxText>
        <OxText variant="mono" selectable>
          {created.bundle.token}
        </OxText>
        <QrCodeView value={created.url} label="Scannez pour rejoindre (hors-ligne)" />
        <OxButton
          label={copied ? 'Lien copié' : 'Copier le lien d’invitation'}
          onPress={() => {
            void Clipboard.setStringAsync(created.url).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
        />
        <OxText variant="caption" selectable numberOfLines={4}>
          {created.url}
        </OxText>
        <OxButton
          label="Retour aux conversations"
          variant="ghost"
          onPress={onBack}
        />
      </OxScreen>
    );
  }

  if (mode === 'group-title') {
    return (
      <OxScreen>
        <OxHeader title="Nouveau groupe" onBack={() => setMode('choose')} />
        <OxText variant="caption">
          Sender Keys : chaque membre chiffre une fois avec sa clé de chaîne.
        </OxText>
        <TextInput
          style={styles.input}
          value={groupTitle}
          onChangeText={setGroupTitle}
          placeholder="Nom du groupe"
          placeholderTextColor={colors.textMuted}
          autoCapitalize="sentences"
        />
        <TimerSummary
          value={ephemeralSec}
          onPress={() => setTimerModal(true)}
        />
        {error ? (
          <OxText variant="caption" danger>
            {error}
          </OxText>
        ) : null}
        <OxButton
          label="Créer l’invitation QR"
          loading={busy}
          onPress={() => void finish('group')}
        />
        <EphemeralModal
          visible={timerModal}
          value={ephemeralSec}
          onChange={setEphemeralSec}
          onClose={() => setTimerModal(false)}
        />
      </OxScreen>
    );
  }

  return (
    <OxScreen>
      <OxHeader title="Créer une invitation" onBack={onBack} />
      <OxText variant="caption">
        Lien HTTPS + jeton haute entropie. Zéro SMS. Échange de clés local via QR.
      </OxText>
      <TimerSummary value={ephemeralSec} onPress={() => setTimerModal(true)} />
      {error ? (
        <OxText variant="caption" danger>
          {error}
        </OxText>
      ) : null}
      <OxButton
        label="1-on-1 (ECDH X25519)"
        loading={busy}
        onPress={() => void finish('dm')}
      />
      <OxButton
        label="Groupe (Sender Keys)"
        variant="secondary"
        disabled={busy}
        onPress={() => setMode('group-title')}
      />
      <EphemeralModal
        visible={timerModal}
        value={ephemeralSec}
        onChange={setEphemeralSec}
        onClose={() => setTimerModal(false)}
      />
    </OxScreen>
  );
}

function TimerSummary({
  value,
  onPress,
}: {
  value: number | null;
  onPress: () => void;
}) {
  return (
    <OxCard>
      <OxText variant="caption">
        Timer éphémère canal ·{' '}
        {value == null ? 'off' : `${value}s après lecture`}
      </OxText>
      <OxButton label="Configurer le timer" variant="ghost" onPress={onPress} />
    </OxCard>
  );
}

function EphemeralModal({
  visible,
  value,
  onChange,
  onClose,
}: {
  visible: boolean;
  value: number | null;
  onChange: (v: number | null) => void;
  onClose: () => void;
}) {
  return (
    <OxModal
      visible={visible}
      title="Timer éphémère"
      message="Appliqué à la conversation créée."
      onClose={onClose}
      secondaryLabel="Fermer"
    >
      <View style={styles.chipRow}>
        {(
          [
            [null, 'Off'],
            [10, '10 s'],
            [30, '30 s'],
            [60, '60 s'],
            [300, '5 min'],
          ] as const
        ).map(([sec, label]) => (
          <OxChip
            key={label}
            label={label}
            selected={value === sec}
            onPress={() => {
              onChange(sec);
              onClose();
            }}
          />
        ))}
      </View>
    </OxModal>
  );
}

const styles = StyleSheet.create({
  input: {
    backgroundColor: colors.bgInput,
    borderRadius: radius.input,
    color: colors.text,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    fontSize: typography.body,
    fontFamily: typography.fontFamily,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
  },
});
