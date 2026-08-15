/**
 * Shared 12-word challenge UI — pick exactly 3 (unordered).
 */
import { Pressable, StyleSheet, View } from 'react-native';

import { Delete } from '../icons/lucide';
import { OxText } from '../ui';
import { colors, radius, space } from '../../constants/theme';
import {
  WORD_GUARD_PICK_COUNT,
  type WordGuardBankItem,
} from '../../services/security/wordGuardCrypto';

export type WordGuardChallengeProps = {
  items: WordGuardBankItem[];
  selectedIds: number[];
  onToggle: (id: number) => void;
  /** Stack-pop the last selected word (selection order). */
  onUndoLast?: () => void;
  disabled?: boolean;
  /** Override the default « Sélectionnez N mots (k/N) » hint. */
  hint?: string;
};

export function WordGuardChallenge({
  items,
  selectedIds,
  onToggle,
  onUndoLast,
  disabled = false,
  hint,
}: WordGuardChallengeProps) {
  const selected = new Set(selectedIds);
  const showUndo = Boolean(onUndoLast) && selectedIds.length > 0;
  const hintText =
    hint ??
    `Sélectionnez ${WORD_GUARD_PICK_COUNT} mots (${selectedIds.length}/${WORD_GUARD_PICK_COUNT})`;

  return (
    <View style={styles.wrap}>
      <View style={styles.hintRow}>
        <OxText variant="caption" muted style={styles.hint}>
          {hintText}
        </OxText>
        {showUndo ? (
          <Pressable
            onPress={onUndoLast}
            disabled={disabled}
            hitSlop={8}
            style={({ pressed }) => [
              styles.undo,
              pressed && !disabled && styles.pressed,
              disabled && styles.disabled,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Annuler le dernier mot"
            accessibilityState={{ disabled }}
          >
            <Delete size={20} color={colors.primary} strokeWidth={2} />
          </Pressable>
        ) : null}
      </View>
      <View style={styles.grid}>
        {items.map((item) => {
          const on = selected.has(item.id);
          return (
            <Pressable
              key={item.id}
              disabled={disabled}
              onPress={() => onToggle(item.id)}
              style={({ pressed }) => [
                styles.chip,
                on && styles.chipOn,
                pressed && styles.pressed,
                disabled && styles.disabled,
              ]}
              accessibilityRole="button"
              accessibilityState={{ selected: on, disabled }}
              accessibilityLabel={item.word}
            >
              <OxText variant="label" style={on ? styles.chipLabelOn : undefined}>
                {item.word}
              </OxText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: space.md,
    width: '100%',
  },
  hintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    minHeight: 32,
  },
  hint: {
    textAlign: 'center',
    flexShrink: 1,
  },
  undo: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
    justifyContent: 'center',
  },
  chip: {
    minWidth: '30%',
    flexGrow: 1,
    maxWidth: '48%',
    paddingVertical: space.md,
    paddingHorizontal: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.bgInput,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipOn: {
    borderColor: colors.primary,
    backgroundColor: colors.primaryMuted,
  },
  chipLabelOn: {
    color: colors.primary,
  },
  pressed: {
    opacity: 0.85,
  },
  disabled: {
    opacity: 0.45,
  },
});
