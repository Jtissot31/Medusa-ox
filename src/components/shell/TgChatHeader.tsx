import { ChevronLeft, MoreVertical, Phone } from '../icons/lucide';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, space, typography } from '../../constants/theme';

import { TgAvatar } from './TgAvatar';

export type TgChatHeaderProps = {
  title: string;
  subtitle: string;
  seed?: string;
  onBack: () => void;
  onMenu?: () => void;
  onCall?: () => void;
  onTitlePress?: () => void;
};

export function TgChatHeader({
  title,
  subtitle,
  seed,
  onBack,
  onMenu,
  onCall,
  onTitlePress,
}: TgChatHeaderProps) {
  const insets = useSafeAreaInsets();
  const titleBlock = (
    <View style={styles.titles}>
      <Text style={styles.title} numberOfLines={1}>
        {title}
      </Text>
      <Text style={styles.subtitle} numberOfLines={1}>
        {subtitle}
      </Text>
    </View>
  );

  return (
    <View style={[styles.bar, { paddingTop: insets.top + space.xs }]}>
      <Pressable onPress={onBack} hitSlop={10} style={styles.back}>
        <ChevronLeft size={28} strokeWidth={2} color={colors.primary} />
      </Pressable>
      <TgAvatar label={title} seed={seed} size={40} />
      {onTitlePress ? (
        <Pressable
          onPress={onTitlePress}
          hitSlop={8}
          style={styles.titlesPress}
          accessibilityRole="button"
          accessibilityLabel="Renommer le contact"
        >
          {titleBlock}
        </Pressable>
      ) : (
        titleBlock
      )}
      {onCall ? (
        <Pressable onPress={onCall} hitSlop={10} style={styles.menu}>
          <Phone size={22} strokeWidth={2} color={colors.primary} />
        </Pressable>
      ) : null}
      {onMenu ? (
        <Pressable onPress={onMenu} hitSlop={10} style={styles.menu}>
          <MoreVertical size={22} strokeWidth={2} color={colors.text} />
        </Pressable>
      ) : (
        <View style={styles.menu} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.sm,
    paddingBottom: 12,
    backgroundColor: colors.bgPrimary,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  back: {
    width: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titles: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
    gap: 2,
    paddingBottom: space.sm,
  },
  titlesPress: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
  },
  title: {
    color: colors.text,
    fontSize: typography.body,
    lineHeight: typography.lineHeight.md,
    fontFamily: typography.fontFamilySemi,
  },
  subtitle: {
    color: colors.textMuted,
    fontSize: typography.meta,
    lineHeight: typography.lineHeight.sm,
    fontFamily: typography.fontFamily,
  },
  menu: {
    width: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
