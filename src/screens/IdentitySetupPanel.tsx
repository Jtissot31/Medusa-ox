import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { OxButton, OxCard, OxText } from '../components/ui';
import {
  buildMnemonicChallenges,
  createAndStoreIdentity,
  createRecoveryPhrase,
  mnemonicChoices,
  splitMnemonicWords,
} from '../crypto';
import { colors, radius, space } from '../constants/theme';

type Step = 'intro' | 'show' | 'confirm' | 'creating' | 'done';

export type IdentitySetupPanelProps = {
  onReady: (fingerprint: string) => void;
};

export function IdentitySetupPanel({ onReady }: IdentitySetupPanelProps) {
  const [step, setStep] = useState<Step>('intro');
  const [mnemonic, setMnemonic] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [challengeIndex, setChallengeIndex] = useState(0);
  const [challenges, setChallenges] = useState<
    Array<{ position: number; answer: string }>
  >([]);

  const words = useMemo(
    () => (mnemonic ? splitMnemonicWords(mnemonic) : []),
    [mnemonic],
  );

  const currentChallenge = challenges[challengeIndex];
  const choices = useMemo(
    () => (currentChallenge ? mnemonicChoices(currentChallenge.answer) : []),
    [currentChallenge],
  );

  const startGenerate = useCallback(() => {
    setError(null);
    const phrase = createRecoveryPhrase();
    setMnemonic(phrase);
    setChallenges(buildMnemonicChallenges(phrase));
    setChallengeIndex(0);
    setStep('show');
  }, []);

  const finalize = useCallback(
    async (phrase: string) => {
      setStep('creating');
      setError(null);
      try {
        const created = await createAndStoreIdentity(phrase);
        setMnemonic(null);
        setStep('done');
        onReady(created.fingerprint);
      } catch (err) {
        setStep('confirm');
        setError(err instanceof Error ? err.message : 'Échec création identité');
      }
    },
    [onReady],
  );

  const answerChallenge = useCallback(
    (word: string) => {
      const challenge = challenges[challengeIndex];
      if (!challenge || !mnemonic) {
        return;
      }
      if (word !== challenge.answer) {
        setError('Mot incorrect — recommencez la confirmation.');
        setChallengeIndex(0);
        setChallenges(buildMnemonicChallenges(mnemonic));
        return;
      }
      setError(null);
      if (challengeIndex + 1 >= challenges.length) {
        void finalize(mnemonic);
        return;
      }
      setChallengeIndex((index) => index + 1);
    },
    [challengeIndex, challenges, finalize, mnemonic],
  );

  if (step === 'intro') {
    return (
      <View>
        <OxCard style={styles.panel}>
          <OxText variant="title">Identité Zero-Knowledge</OxText>
          <OxText variant="caption">
            Aucun téléphone, e-mail ou nom. Une phrase BIP-39 de 12 mots dérive
            votre clé Ed25519 / X25519 (Argon2id). Notez-la une seule fois — elle
            ne sera plus affichée.
          </OxText>
          <OxButton label="Générer la phrase" variant="cyber" onPress={startGenerate} />
        </OxCard>
      </View>
    );
  }

  if (step === 'show' && mnemonic) {
    return (
      <OxCard style={styles.panel}>
        <OxText variant="title">Phrase de récupération</OxText>
        <OxText variant="caption" danger>
          Écrivez-la hors ligne. Elle ne sera plus jamais affichée.
        </OxText>
        <View style={styles.grid}>
          {words.map((word, index) => (
            <View key={`${index}-${word}`} style={styles.wordChip}>
              <OxText variant="mono">{index + 1}</OxText>
              <OxText variant="label">{word}</OxText>
            </View>
          ))}
        </View>
        <OxButton
          label="Je l’ai notée — confirmer"
          onPress={() => setStep('confirm')}
        />
      </OxCard>
    );
  }

  if (step === 'confirm' && currentChallenge) {
    return (
      <OxCard style={styles.panel}>
        <OxText variant="title">Confirmation</OxText>
        <OxText variant="caption">
          Quel est le mot n°{currentChallenge.position} ? ({challengeIndex + 1}/
          {challenges.length})
        </OxText>
        {error ? (
          <OxText variant="caption" danger>
            {error}
          </OxText>
        ) : null}
        <View style={styles.choices}>
          {choices.map((word) => (
            <Pressable
              key={word}
              style={({ pressed }) => [styles.choice, pressed && styles.pressed]}
              onPress={() => answerChallenge(word)}
            >
              <OxText variant="label">{word}</OxText>
            </Pressable>
          ))}
        </View>
      </OxCard>
    );
  }

  if (step === 'creating') {
    return (
      <OxCard style={styles.panel}>
        <ActivityIndicator color={colors.primary} />
        <OxText variant="caption">
          Dérivation Argon2id + enregistrement biométrique…
        </OxText>
      </OxCard>
    );
  }

  return null;
}

const styles = StyleSheet.create({
  panel: {
    gap: space.md,
    marginTop: space.md,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  wordChip: {
    width: '30%',
    flexGrow: 1,
    backgroundColor: colors.bgInput,
    borderRadius: radius.input,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    flexDirection: 'row',
    gap: 6,
    alignItems: 'center',
  },
  choices: {
    gap: space.sm,
  },
  choice: {
    backgroundColor: colors.bgInput,
    borderRadius: radius.input,
    borderWidth: 1,
    borderColor: colors.border,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.85,
  },
});
