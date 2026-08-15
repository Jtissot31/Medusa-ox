import { Search } from '../icons/lucide';
import { StyleSheet, TextInput, View } from 'react-native';

import { colors, radius, space, typography } from '../../constants/theme';

export type TgSearchBarProps = {
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  onSubmitEditing?: () => void;
  returnKeyType?: 'send' | 'search' | 'done' | 'go' | 'next' | 'default';
};

export function TgSearchBar({
  value,
  onChangeText,
  placeholder = 'Rechercher',
  onSubmitEditing,
  returnKeyType = 'search',
}: TgSearchBarProps) {
  return (
    <View style={styles.wrap}>
      <Search size={18} strokeWidth={2} color={colors.textMuted} />
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.textMuted}
        style={styles.input}
        autoCorrect={false}
        autoCapitalize="none"
        autoComplete="off"
        clearButtonMode="while-editing"
        returnKeyType={returnKeyType}
        onSubmitEditing={onSubmitEditing}
        blurOnSubmit={false}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.searchTrack,
    borderRadius: radius.pill,
    paddingHorizontal: space.lg,
    minHeight: 40,
    gap: space.sm,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
  },
  input: {
    flex: 1,
    color: colors.text,
    fontSize: typography.caption,
    fontFamily: typography.fontFamily,
    paddingVertical: space.sm,
  },
});
