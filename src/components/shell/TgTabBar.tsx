import {
  Lock,
  MessageCircle,
  Phone,
  User,
  Users,
  type LucideIcon,
} from '../icons/lucide';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, space, typography } from '../../constants/theme';

export type TgTabId = 'chats' | 'contacts' | 'calls' | 'vault' | 'profile';

export type TgTabBarProps = {
  active: TgTabId;
  onChange: (tab: TgTabId) => void;
  chatsBadge?: number;
  contactsBadge?: number;
};

/** Pill content height (vertical padding + icon + label). */
export const TG_FLOATING_TAB_PILL_HEIGHT = 52;
/** Horizontal inset from screen edges. */
export const TG_FLOATING_TAB_SIDE_MARGIN = 14;
/** Gap between pill bottom and home-indicator / safe inset. */
export const TG_FLOATING_TAB_BOTTOM_GAP = 8;

/** Total height reserved from screen bottom for the floating tab bar. */
export function floatingTabBarReservedHeight(bottomInset: number): number {
  return (
    TG_FLOATING_TAB_PILL_HEIGHT +
    TG_FLOATING_TAB_BOTTOM_GAP +
    Math.max(bottomInset, space.sm)
  );
}

const ICON_SIZE = 18;
const STROKE = 2;

const TABS: Array<{ id: TgTabId; label: string; Icon: LucideIcon }> = [
  { id: 'chats', label: 'Chat', Icon: MessageCircle },
  { id: 'contacts', label: 'Contacts', Icon: Users },
  { id: 'calls', label: 'Appels', Icon: Phone },
  { id: 'vault', label: 'Coffre', Icon: Lock },
  { id: 'profile', label: 'Profil', Icon: User },
];

export function TgTabBar({
  active,
  onChange,
  chatsBadge = 0,
  contactsBadge = 0,
}: TgTabBarProps) {
  const insets = useSafeAreaInsets();
  const bottomPad =
    Math.max(insets.bottom, space.sm) + TG_FLOATING_TAB_BOTTOM_GAP;

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.wrap,
        {
          paddingBottom: bottomPad,
          paddingHorizontal: TG_FLOATING_TAB_SIDE_MARGIN,
        },
      ]}
    >
      <View style={styles.pill}>
        {TABS.map((tab) => {
          const on = tab.id === active;
          const Icon = tab.Icon;
          const tint = on ? colors.primary : colors.text;
          const badgeCount =
            tab.id === 'chats'
              ? chatsBadge
              : tab.id === 'contacts'
                ? contactsBadge
                : 0;
          return (
            <Pressable
              key={tab.id}
              onPress={() => onChange(tab.id)}
              style={[styles.item, on && styles.itemOn]}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
            >
              <View style={styles.iconWrap}>
                <Icon size={ICON_SIZE} strokeWidth={STROKE} color={tint} />
                {badgeCount > 0 ? (
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>
                      {badgeCount > 99 ? '99+' : String(badgeCount)}
                    </Text>
                  </View>
                ) : null}
              </View>
              <Text
                style={[styles.label, on && styles.labelOn]}
                numberOfLines={1}
              >
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 40,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(12, 12, 14, 0.94)',
    borderRadius: 999,
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    shadowColor: '#000',
    shadowOpacity: 0.45,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 12,
  },
  item: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingVertical: 6,
    paddingHorizontal: 2,
    borderRadius: 18,
  },
  itemOn: {
    /** Pale grey chip behind icon + label (lighter than the pill bar). */
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
  },
  iconWrap: {
    position: 'relative',
  },
  label: {
    color: colors.text,
    fontSize: 9,
    fontFamily: typography.fontFamilyMedium,
    maxWidth: '100%',
    textAlign: 'center',
  },
  labelOn: {
    color: colors.primary,
  },
  badge: {
    position: 'absolute',
    top: -5,
    right: -11,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontFamily: typography.fontFamilyBold,
  },
});
