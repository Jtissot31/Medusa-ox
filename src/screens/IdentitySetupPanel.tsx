/**
 * Silent ZK identity bootstrap — BIP-39 generated and stored without a memorize/quiz game.
 */
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { OxCard, OxText } from '../components/ui';
import {
  createAndStoreIdentity,
  createRecoveryPhrase,
} from '../crypto';
import { colors, space } from '../constants/theme';

export type IdentitySetupPanelProps = {
  onReady: (fingerprint: string) => void;
};

export function IdentitySetupPanel({ onReady }: IdentitySetupPanelProps) {
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) {
      return;
    }
    started.current = true;
    void (async () => {
      setError(null);
      try {
        const phrase = createRecoveryPhrase();
        const created = await createAndStoreIdentity(phrase);
        onReady(created.fingerprint);
      } catch (err) {
        started.current = false;
        setError(
          err instanceof Error ? err.message : 'Échec création identité',
        );
      }
    })();
  }, [onReady]);

  return (
    <View>
      <OxCard style={styles.panel}>
        <OxText variant="title">Identité Zero-Knowledge</OxText>
        <OxText variant="caption">
          Génération locale d’une clé Ed25519 / X25519 (BIP-39 → Argon2id). Aucun
          téléphone, e-mail ou nom.
        </OxText>
        {error ? (
          <OxText variant="caption" danger>
            {error}
          </OxText>
        ) : (
          <>
            <ActivityIndicator color={colors.primary} />
            <OxText variant="caption" muted>
              Création de l’identité…
            </OxText>
          </>
        )}
      </OxCard>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    gap: space.md,
    marginTop: space.md,
  },
});
