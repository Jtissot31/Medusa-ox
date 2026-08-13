import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View, type ViewStyle } from 'react-native';

import { colors, PAGE_PADDING_HORIZONTAL, space } from '../../constants/theme';

export type OxScreenProps = {
  children: ReactNode;
  scroll?: boolean;
  style?: ViewStyle;
  contentStyle?: ViewStyle;
};

export function OxScreen({
  children,
  scroll = true,
  style,
  contentStyle,
}: OxScreenProps) {
  if (!scroll) {
    return (
      <View style={[styles.root, style]}>
        <View style={contentStyle}>{children}</View>
      </View>
    );
  }

  return (
    <ScrollView
      style={[styles.root, style]}
      contentContainerStyle={[styles.content, contentStyle]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      {children}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bgPrimary,
  },
  content: {
    paddingHorizontal: PAGE_PADDING_HORIZONTAL,
    paddingTop: space.lg,
    paddingBottom: space.hero,
    gap: space.md,
  },
});
