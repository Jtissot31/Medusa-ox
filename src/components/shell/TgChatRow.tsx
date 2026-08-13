import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Check, CheckCheck, MessageCircle, Phone } from '../icons/lucide';
import { colors, radius, space, typography } from '../../constants/theme';
import type { DeliveryStatus } from '../../messages/types';

import { TgAvatar } from './TgAvatar';

export type TgChatRowProps = {
  title: string;
  preview: string;
  timeLabel: string;
  unreadCount?: number;
  seed?: string;
  /** Last preview message was sent by the current user. */
  fromMe?: boolean;
  /** Outbound delivery ticks — only used when `fromMe` and unread is 0. */
  deliveryStatus?: DeliveryStatus | null;
  /** `card` — compact surface for Contacts / Appels; default stays Telegram-flat. */
  variant?: 'default' | 'card';
  /** Contacts: open chat (MessageCircle). Nested Pressable — does not fire row onPress. */
  onMessagePress?: () => void;
  /** Contacts: start call confirm (Phone). Nested Pressable — does not fire row onPress. */
  onCallPress?: () => void;
  onPress: () => void;
};

export function TgChatRow({
  title,
  preview,
  timeLabel,
  unreadCount = 0,
  seed,
  fromMe = false,
  deliveryStatus = null,
  variant = 'default',
  onMessagePress,
  onCallPress,
  onPress,
}: TgChatRowProps) {
  const isCard = variant === 'card';
  const hasActions = onMessagePress != null || onCallPress != null;
  const previewText = fromMe ? `Vous: ${preview}` : preview;
  const showDeliveryTicks =
    fromMe && unreadCount === 0 && (deliveryStatus === 'sent' || deliveryStatus === 'delivered');
  const showMeta =
    !hasActions &&
    (!isCard || timeLabel.length > 0 || unreadCount > 0 || showDeliveryTicks);

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        isCard && styles.rowCard,
        pressed && (isCard ? styles.pressedCard : styles.pressed),
      ]}
    >
      <TgAvatar label={title} seed={seed} size={isCard ? 34 : 54} />
      <View style={[styles.center, isCard && styles.centerCard]}>
        <Text style={[styles.title, isCard && styles.titleCard]} numberOfLines={1}>
          {title}
        </Text>
        <Text
          style={[styles.preview, isCard && styles.previewCard]}
          numberOfLines={1}
        >
          {previewText}
        </Text>
      </View>
      {hasActions ? (
        <View style={styles.actions}>
          {onMessagePress ? (
            <Pressable
              onPress={onMessagePress}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Ouvrir la discussion"
              style={({ pressed }) => [
                styles.actionBtn,
                pressed && styles.actionBtnPressed,
              ]}
            >
              <MessageCircle size={18} strokeWidth={2} color={colors.text} />
            </Pressable>
          ) : null}
          {onCallPress ? (
            <Pressable
              onPress={onCallPress}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Appeler"
              style={({ pressed }) => [
                styles.actionBtn,
                pressed && styles.actionBtnPressed,
              ]}
            >
              <Phone size={18} strokeWidth={2} color={colors.text} />
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {showMeta ? (
        <View style={styles.meta}>
          {timeLabel.length > 0 ? (
            <Text style={styles.time}>{timeLabel}</Text>
          ) : null}
          {unreadCount > 0 ? (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>
                {unreadCount > 99 ? '99+' : String(unreadCount)}
              </Text>
            </View>
          ) : showDeliveryTicks ? (
            <View style={styles.ticks}>
              {deliveryStatus === 'delivered' ? (
                <CheckCheck size={14} strokeWidth={2.5} color={colors.primary} />
              ) : (
                <Check size={14} strokeWidth={2.5} color={colors.textMuted} />
              )}
            </View>
          ) : !isCard ? (
            <View style={styles.badgeSpacer} />
          ) : null}
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space.lg,
    paddingVertical: space.lg,
    gap: space.lg,
    marginBottom: space.xs,
  },
  rowCard: {
    marginHorizontal: space.lg,
    marginBottom: 7,
    paddingHorizontal: space.md,
    paddingVertical: 7,
    gap: space.md,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
  },
  pressed: {
    backgroundColor: colors.surfaceElevated,
  },
  pressedCard: {
    backgroundColor: colors.surfaceElevated,
  },
  center: {
    flex: 1,
    gap: space.xs,
    minWidth: 0,
  },
  centerCard: {
    gap: 2,
  },
  title: {
    color: colors.text,
    fontSize: typography.body,
    fontFamily: typography.fontFamilySemi,
  },
  titleCard: {
    fontSize: typography.caption,
  },
  preview: {
    color: colors.textMuted,
    fontSize: typography.meta,
    fontFamily: typography.fontFamily,
  },
  previewCard: {
    fontSize: typography.micro,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  actionBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
  },
  actionBtnPressed: {
    backgroundColor: colors.surfaceElevated,
  },
  meta: {
    alignItems: 'flex-end',
    gap: space.sm,
    minWidth: 48,
  },
  time: {
    color: colors.textMuted,
    fontSize: typography.micro,
    fontFamily: typography.fontFamily,
  },
  badge: {
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  badgeText: {
    color: colors.bgPrimary,
    fontSize: 11,
    fontFamily: typography.fontFamilyBold,
  },
  badgeSpacer: {
    height: 22,
  },
  ticks: {
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
