/**
 * Paramètres de sécurité — codes principal / leurre / contrainte + secousse.
 * Copie FR. Ne révèle jamais le mode sur l’écran de verrouillage.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';

import { ChevronLeft } from '../components/icons/lucide';
import { OxButton, OxCard, OxScreen, OxText } from '../components/ui';
import { colors, radius, space, typography } from '../constants/theme';
import {
  clearDecoyPin,
  clearDuressPin,
  getPinConfigStatus,
  setDecoyPin,
  setDuressPin,
  setPrimaryPin,
  updateSecurityVaultOptions,
  VAULT_PIN_MAX_LEN,
  VAULT_PIN_MIN_LEN,
  type PinConfigStatus,
} from '../services/security/securityVault';

export type SecuritySettingsScreenProps = {
  onBack: () => void;
};

type DraftField = 'primary' | 'decoy' | 'duress' | 'clearDecoy' | 'clearDuress' | null;

export function SecuritySettingsScreen({ onBack }: SecuritySettingsScreenProps) {
  const [status, setStatus] = useState<PinConfigStatus | null>(null);
  const [draft, setDraft] = useState<DraftField>(null);
  const [pinA, setPinA] = useState('');
  const [pinB, setPinB] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    setStatus(await getPinConfigStatus());
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const resetDraft = () => {
    setDraft(null);
    setPinA('');
    setPinB('');
  };

  const onSave = async () => {
    if (!draft || draft === 'clearDecoy' || draft === 'clearDuress') return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      if (pinA !== pinB) {
        throw new Error('Les codes ne correspondent pas.');
      }
      if (draft === 'primary') await setPrimaryPin(pinA);
      if (draft === 'decoy') await setDecoyPin(pinA);
      if (draft === 'duress') await setDuressPin(pinA);
      setMessage('Enregistré.');
      resetDraft();
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const onClear = async () => {
    if (draft !== 'clearDecoy' && draft !== 'clearDuress') return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      if (draft === 'clearDecoy') await clearDecoyPin(pinA);
      if (draft === 'clearDuress') await clearDuressPin(pinA);
      setMessage('Supprimé.');
      resetDraft();
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const onShakeToggle = (value: boolean) => {
    void updateSecurityVaultOptions({ shakeToWipe: value }).then(() => reload());
  };

  const web = Platform.OS === 'web';

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Pressable
          onPress={onBack}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="Retour"
          style={({ pressed }) => [styles.back, pressed && styles.pressed]}
        >
          <ChevronLeft size={22} color={colors.text} strokeWidth={2} />
        </Pressable>
        <Text style={styles.title}>Sécurité avancée</Text>
        <View style={styles.backPlaceholder} />
      </View>

      <OxScreen contentStyle={styles.content}>
        {web ? (
          <OxCard style={styles.section}>
            <OxText variant="label">Limites web</OxText>
            <OxText variant="caption" muted>
              SecureStore et SQLCipher ne sont pas disponibles sur le web. Les codes
              PIN, le purge d’urgence et la secousse fonctionnent uniquement sur iOS /
              Android (build natif).
            </OxText>
          </OxCard>
        ) : null}

        <OxCard style={styles.section}>
          <OxText variant="label">Code principal</OxText>
          <OxText variant="caption" muted>
            Déverrouille vos données réelles. Distinct du code leurre et du code
            contrainte.
          </OxText>
          <OxText variant="caption">
            {status?.primary ? 'Configuré' : 'Non configuré'}
          </OxText>
          {draft === 'primary' ? (
            <PinDraft
              pinA={pinA}
              pinB={pinB}
              setPinA={setPinA}
              setPinB={setPinB}
              busy={busy}
              onCancel={resetDraft}
              onSave={() => void onSave()}
            />
          ) : (
            <OxButton
              label={status?.primary ? 'Modifier le code principal' : 'Définir le code principal'}
              variant="cyber"
              onPress={() => {
                resetDraft();
                setDraft('primary');
                setMessage(null);
                setError(null);
              }}
              style={styles.gapTop}
            />
          )}
        </OxCard>

        <OxCard style={styles.section}>
          <OxText variant="label">Code leurre</OxText>
          <OxText variant="caption" muted>
            Ouvre un coffre séparé avec un contenu plausible. L’interface reste
            identique (Money coPilot).
          </OxText>
          <OxText variant="caption">
            {status?.decoy ? 'Configuré' : 'Non configuré'}
          </OxText>
          {draft === 'decoy' ? (
            <PinDraft
              pinA={pinA}
              pinB={pinB}
              setPinA={setPinA}
              setPinB={setPinB}
              busy={busy}
              onCancel={resetDraft}
              onSave={() => void onSave()}
            />
          ) : draft === 'clearDecoy' ? (
            <ClearDraft
              pinA={pinA}
              setPinA={setPinA}
              busy={busy}
              onCancel={resetDraft}
              onConfirm={() => void onClear()}
            />
          ) : (
            <View style={styles.rowBtns}>
              <OxButton
                label={status?.decoy ? 'Modifier' : 'Définir'}
                variant="secondary"
                onPress={() => {
                  resetDraft();
                  setDraft('decoy');
                  setMessage(null);
                  setError(null);
                }}
              />
              {status?.decoy ? (
                <OxButton
                  label="Supprimer"
                  variant="ghost"
                  onPress={() => {
                    resetDraft();
                    setDraft('clearDecoy');
                    setMessage(null);
                    setError(null);
                  }}
                />
              ) : null}
            </View>
          )}
        </OxCard>

        <OxCard style={styles.section}>
          <OxText variant="label">Code contrainte (urgence)</OxText>
          <OxText variant="caption" muted>
            Efface immédiatement les clés, les bases principale et leurre, puis
            réinitialise l’app.
          </OxText>
          <OxText variant="caption">
            {status?.duress ? 'Configuré' : 'Non configuré'}
          </OxText>
          {draft === 'duress' ? (
            <PinDraft
              pinA={pinA}
              pinB={pinB}
              setPinA={setPinA}
              setPinB={setPinB}
              busy={busy}
              onCancel={resetDraft}
              onSave={() => void onSave()}
            />
          ) : draft === 'clearDuress' ? (
            <ClearDraft
              pinA={pinA}
              setPinA={setPinA}
              busy={busy}
              onCancel={resetDraft}
              onConfirm={() => void onClear()}
            />
          ) : (
            <View style={styles.rowBtns}>
              <OxButton
                label={status?.duress ? 'Modifier' : 'Définir'}
                variant="danger"
                onPress={() => {
                  resetDraft();
                  setDraft('duress');
                  setMessage(null);
                  setError(null);
                }}
              />
              {status?.duress ? (
                <OxButton
                  label="Supprimer"
                  variant="ghost"
                  onPress={() => {
                    resetDraft();
                    setDraft('clearDuress');
                    setMessage(null);
                    setError(null);
                  }}
                />
              ) : null}
            </View>
          )}
        </OxCard>

        <OxCard style={styles.section}>
          <View style={styles.toggleRow}>
            <View style={styles.toggleText}>
              <OxText variant="label">Secousse pour effacer</OxText>
              <OxText variant="caption" muted>
                Sur l’écran de verrouillage uniquement. Même purge que le code
                contrainte.
              </OxText>
            </View>
            <Switch
              value={Boolean(status?.options.shakeToWipe) && !web}
              disabled={web}
              onValueChange={onShakeToggle}
              trackColor={{
                false: colors.toggleTrackOff,
                true: colors.toggleTrackOn,
              }}
              thumbColor={colors.toggleThumb}
              ios_backgroundColor={colors.toggleTrackOff}
            />
          </View>
        </OxCard>

        {error ? (
          <OxText variant="caption" danger>
            {error}
          </OxText>
        ) : null}
        {message ? (
          <OxText variant="caption" muted>
            {message}
          </OxText>
        ) : null}

        <OxText variant="caption" muted>
          Codes : {VAULT_PIN_MIN_LEN}–{VAULT_PIN_MAX_LEN} chiffres. Chaque code doit
          être unique.
        </OxText>
      </OxScreen>
    </View>
  );
}

type PinDraftProps = {
  pinA: string;
  pinB: string;
  setPinA: (v: string) => void;
  setPinB: (v: string) => void;
  busy: boolean;
  onCancel: () => void;
  onSave: () => void;
};

function PinDraft({
  pinA,
  pinB,
  setPinA,
  setPinB,
  busy,
  onCancel,
  onSave,
}: PinDraftProps) {
  return (
    <View style={styles.draft}>
      <TextInput
        value={pinA}
        onChangeText={(t) => setPinA(t.replace(/\D/g, '').slice(0, VAULT_PIN_MAX_LEN))}
        keyboardType="number-pad"
        secureTextEntry
        placeholder="Nouveau code"
        placeholderTextColor={colors.textMuted}
        style={styles.input}
        maxLength={VAULT_PIN_MAX_LEN}
      />
      <TextInput
        value={pinB}
        onChangeText={(t) => setPinB(t.replace(/\D/g, '').slice(0, VAULT_PIN_MAX_LEN))}
        keyboardType="number-pad"
        secureTextEntry
        placeholder="Confirmer"
        placeholderTextColor={colors.textMuted}
        style={styles.input}
        maxLength={VAULT_PIN_MAX_LEN}
      />
      <View style={styles.rowBtns}>
        <OxButton label="Annuler" variant="ghost" onPress={onCancel} disabled={busy} />
        <OxButton
          label="Enregistrer"
          variant="cyber"
          onPress={onSave}
          loading={busy}
          disabled={pinA.length < VAULT_PIN_MIN_LEN}
        />
      </View>
    </View>
  );
}

type ClearDraftProps = {
  pinA: string;
  setPinA: (v: string) => void;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
};

function ClearDraft({
  pinA,
  setPinA,
  busy,
  onCancel,
  onConfirm,
}: ClearDraftProps) {
  return (
    <View style={styles.draft}>
      <OxText variant="caption" muted>
        Confirmez avec le code actuel.
      </OxText>
      <TextInput
        value={pinA}
        onChangeText={(t) => setPinA(t.replace(/\D/g, '').slice(0, VAULT_PIN_MAX_LEN))}
        keyboardType="number-pad"
        secureTextEntry
        placeholder="Code actuel"
        placeholderTextColor={colors.textMuted}
        style={styles.input}
        maxLength={VAULT_PIN_MAX_LEN}
      />
      <View style={styles.rowBtns}>
        <OxButton label="Annuler" variant="ghost" onPress={onCancel} disabled={busy} />
        <OxButton
          label="Confirmer"
          variant="danger"
          onPress={onConfirm}
          loading={busy}
          disabled={pinA.length < VAULT_PIN_MIN_LEN}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bgPrimary,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.md,
    paddingTop: space.sm,
    paddingBottom: space.md,
  },
  back: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backPlaceholder: {
    width: 36,
  },
  title: {
    color: colors.text,
    fontSize: typography.size.lg,
    fontFamily: typography.fontFamilyHeavy,
  },
  content: {
    gap: space.md,
    paddingTop: space.xs,
  },
  section: {
    gap: space.sm,
  },
  draft: {
    gap: space.sm,
    marginTop: space.sm,
  },
  input: {
    backgroundColor: colors.input,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    color: colors.text,
    fontFamily: typography.fontFamily,
    fontSize: typography.size.md,
  },
  rowBtns: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
    marginTop: space.sm,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  toggleText: {
    flex: 1,
    gap: space.xs,
  },
  gapTop: {
    marginTop: space.sm,
  },
  pressed: {
    opacity: 0.85,
  },
});
