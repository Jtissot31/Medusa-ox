import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Check, ScanLine, X } from '../icons/lucide';
import { colors, radius, space, typography } from '../../constants/theme';
import { wipeBytes } from '../../crypto/bytes';
import {
  scanMediaMetadataProgressive,
  type MetadataScanResult,
  type MetadataScanStep,
} from '../../services/media/metadataStripper';
import { getMediaVault, type MediaVaultItem } from '../../vault';

export type VaultMetadataAnalyserOverlayProps = {
  visible: boolean;
  itemId: string | null;
  onClose: () => void;
  /** Persist scan finished — parent updates grid / viewer item. */
  onScanned: (item: MediaVaultItem) => void;
  /** Optional deep-dive into the heavy metadata sheet. */
  onDetails?: () => void;
};

function verdictLabelFr(verdict: MetadataScanStep['verdict']): string {
  switch (verdict) {
    case 'running':
      return '…';
    case 'propre':
      return 'propre';
    case 'trouve':
      return 'trouvé';
    case 'na':
      return 'n/a';
    default:
      return '';
  }
}

function summaryCopyFr(result: MetadataScanResult): {
  badge: string;
  clean: boolean;
  body: string;
} {
  if (result.residueCount === 0) {
    return {
      badge: 'Propre',
      clean: true,
      body: 'Aucun marqueur résiduel détecté sur ce média.',
    };
  }
  const n = result.residueCount;
  return {
    badge: n === 1 ? '1 résidu' : `${n} résidus`,
    clean: false,
    body:
      n === 1
        ? '1 type de métadonnée résiduelle détecté.'
        : `${n} types de métadonnées résiduelles détectés.`,
  };
}

/**
 * Compact live Analyser overlay — decrypt in RAM, step-by-step scan, brief résumé.
 */
export function VaultMetadataAnalyserOverlay({
  visible,
  itemId,
  onClose,
  onScanned,
  onDetails,
}: VaultMetadataAnalyserOverlayProps) {
  const insets = useSafeAreaInsets();
  const [steps, setSteps] = useState<MetadataScanStep[]>([]);
  const [phase, setPhase] = useState<'idle' | 'decrypt' | 'scan' | 'done' | 'error'>(
    'idle',
  );
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<MetadataScanResult | null>(null);
  const runIdRef = useRef(0);

  const reset = useCallback(() => {
    setSteps([]);
    setPhase('idle');
    setError(null);
    setResult(null);
  }, []);

  useEffect(() => {
    if (!visible || !itemId) {
      reset();
      return;
    }

    const runId = ++runIdRef.current;
    let cancelled = false;

    void (async () => {
      setPhase('decrypt');
      setError(null);
      setResult(null);
      setSteps([]);

      let bytes: Uint8Array | null = null;
      try {
        const decrypted = await getMediaVault().decryptItem(itemId);
        if (cancelled || runId !== runIdRef.current) {
          if (decrypted) {
            wipeBytes(decrypted.bytes);
          }
          return;
        }
        if (!decrypted) {
          throw new Error('Média introuvable.');
        }
        bytes = decrypted.bytes;

        setPhase('scan');
        const scan = await scanMediaMetadataProgressive(bytes, (event) => {
          if (cancelled || runId !== runIdRef.current) {
            return;
          }
          setSteps(event.steps);
        });

        if (cancelled || runId !== runIdRef.current) {
          return;
        }

        const updated = await getMediaVault().applyMetadataScan(itemId, scan);
        if (cancelled || runId !== runIdRef.current) {
          return;
        }
        if (!updated) {
          throw new Error('Impossible d’enregistrer le scan.');
        }

        setResult(scan);
        setPhase('done');
        onScanned(updated);
      } catch (e) {
        if (cancelled || runId !== runIdRef.current) {
          return;
        }
        setError(
          e instanceof Error ? e.message : 'Échec de l’analyse des métadonnées.',
        );
        setPhase('error');
      } finally {
        if (bytes) {
          wipeBytes(bytes);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [visible, itemId, onScanned, reset]);

  const summary = result ? summaryCopyFr(result) : null;
  const busy = phase === 'decrypt' || phase === 'scan';

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <View style={styles.overlay}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityLabel="Fermer l’analyseur"
        />
        <View
          style={[
            styles.card,
            { marginBottom: Math.max(insets.bottom, space.md) },
          ]}
        >
          <View style={styles.header}>
            <View style={styles.headerTitleRow}>
              <ScanLine size={16} color={colors.primary} strokeWidth={2} />
              <Text style={styles.title}>Analyseur</Text>
            </View>
            <Pressable
              onPress={onClose}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel="Fermer"
            >
              <X size={18} color={colors.textMuted} />
            </Pressable>
          </View>

          {phase === 'decrypt' ? (
            <View style={styles.decryptRow}>
              <ActivityIndicator color={colors.primary} size="small" />
              <Text style={styles.decryptText}>Déchiffrement en mémoire…</Text>
            </View>
          ) : null}

          {steps.length > 0 ? (
            <View style={styles.steps}>
              {steps.map((step) => {
                const verdict = verdictLabelFr(step.verdict);
                const found = step.verdict === 'trouve';
                const clean = step.verdict === 'propre';
                const running = step.verdict === 'running';
                return (
                  <View key={step.id} style={styles.stepRow}>
                    <Text
                      style={[
                        styles.stepLabel,
                        running && styles.stepLabelActive,
                        step.verdict === 'pending' && styles.stepLabelPending,
                      ]}
                    >
                      {step.labelFr}
                      {running ? '…' : ''}
                    </Text>
                    {running ? (
                      <ActivityIndicator color={colors.primary} size="small" />
                    ) : verdict ? (
                      <Text
                        style={[
                          styles.stepVerdict,
                          found && styles.stepVerdictFound,
                          clean && styles.stepVerdictClean,
                        ]}
                      >
                        {verdict}
                      </Text>
                    ) : null}
                  </View>
                );
              })}
            </View>
          ) : null}

          {phase === 'done' && summary ? (
            <View
              style={[
                styles.summary,
                summary.clean ? styles.summaryClean : styles.summaryWarn,
              ]}
            >
              <View style={styles.summaryBadgeRow}>
                {summary.clean ? (
                  <Check size={14} color={colors.success} strokeWidth={3} />
                ) : null}
                <Text
                  style={[
                    styles.summaryBadge,
                    summary.clean
                      ? styles.summaryBadgeClean
                      : styles.summaryBadgeWarn,
                  ]}
                >
                  {summary.badge}
                </Text>
              </View>
              <Text style={styles.summaryBody}>{summary.body}</Text>
            </View>
          ) : null}

          {phase === 'error' && error ? (
            <Text style={styles.errorText}>{error}</Text>
          ) : null}

          {busy ? (
            <Text style={styles.hintText}>Scan en cours…</Text>
          ) : null}

          {phase === 'done' || phase === 'error' ? (
            <View style={styles.footer}>
              {phase === 'done' && onDetails ? (
                <Pressable
                  onPress={onDetails}
                  accessibilityRole="button"
                  accessibilityLabel="Voir les détails"
                >
                  <Text style={styles.detailsLink}>Détails</Text>
                </Pressable>
              ) : (
                <View />
              )}
              <Pressable
                onPress={onClose}
                style={styles.closeBtn}
                accessibilityRole="button"
                accessibilityLabel="Fermer"
              >
                <Text style={styles.closeBtnText}>Fermer</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: colors.overlay,
    justifyContent: 'center',
    paddingHorizontal: space.lg,
  },
  card: {
    backgroundColor: colors.bgModal,
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.md,
    gap: space.md,
    maxWidth: 420,
    width: '100%',
    alignSelf: 'center',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    color: colors.text,
    fontSize: 16,
    fontFamily: typography.fontFamilyMedium,
  },
  decryptRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 4,
  },
  decryptText: {
    color: colors.textSecondary,
    fontSize: 13,
    fontFamily: typography.fontFamily,
  },
  steps: {
    gap: 8,
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 22,
  },
  stepLabel: {
    color: colors.text,
    fontSize: 14,
    fontFamily: typography.fontFamily,
  },
  stepLabelActive: {
    color: colors.primary,
  },
  stepLabelPending: {
    color: colors.textMuted,
  },
  stepVerdict: {
    fontSize: 12,
    fontFamily: typography.fontFamilyMedium,
    color: colors.textMuted,
    textTransform: 'lowercase',
  },
  stepVerdictClean: {
    color: colors.success,
  },
  stepVerdictFound: {
    color: colors.warning,
  },
  summary: {
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm + 2,
    gap: 4,
  },
  summaryClean: {
    backgroundColor: colors.successMuted,
  },
  summaryWarn: {
    backgroundColor: colors.warningMuted,
  },
  summaryBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  summaryBadge: {
    fontSize: 14,
    fontFamily: typography.fontFamilyMedium,
  },
  summaryBadgeClean: {
    color: colors.success,
  },
  summaryBadgeWarn: {
    color: colors.warning,
  },
  summaryBody: {
    color: colors.textSecondary,
    fontSize: 13,
    lineHeight: 18,
    fontFamily: typography.fontFamily,
  },
  errorText: {
    color: colors.danger,
    fontSize: 13,
    fontFamily: typography.fontFamily,
  },
  hintText: {
    color: colors.textMuted,
    fontSize: 12,
    fontFamily: typography.fontFamily,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 2,
  },
  detailsLink: {
    color: colors.primary,
    fontSize: 13,
    fontFamily: typography.fontFamilyMedium,
  },
  closeBtn: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: radius.md,
    backgroundColor: colors.modalAction,
  },
  closeBtnText: {
    color: colors.text,
    fontSize: 13,
    fontFamily: typography.fontFamilyMedium,
  },
});
