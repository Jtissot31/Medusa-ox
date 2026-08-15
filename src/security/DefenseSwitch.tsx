/**
 * Switch style Ghost Mode (AliasSettingsCard) — Verrouillage & Défense.
 */
import { Switch } from 'react-native';

import { colors } from '../constants/theme';

export type DefenseSwitchProps = {
  value: boolean;
  disabled?: boolean;
  onValueChange?: (value: boolean) => void;
  accessibilityLabel: string;
};

export function DefenseSwitch({
  value,
  disabled = false,
  onValueChange,
  accessibilityLabel,
}: DefenseSwitchProps) {
  return (
    <Switch
      value={value}
      disabled={disabled || !onValueChange}
      onValueChange={onValueChange}
      trackColor={{
        false: colors.border,
        true: colors.primaryMuted,
      }}
      thumbColor={value && !disabled ? colors.primary : colors.textMuted}
      ios_backgroundColor={colors.border}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
    />
  );
}
