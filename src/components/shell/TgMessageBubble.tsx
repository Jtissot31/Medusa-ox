import { Check, CheckCheck } from '../icons/lucide';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { HoldToRevealMessage } from '../chat/HoldToRevealMessage';
import { colors, space, typography } from '../../constants/theme';
import type { DeliveryStatus } from '../../messages/types';
import { noSelectTextStyle } from '../../security/clipboardGuard';

const BUBBLE_RADIUS = 16;
const TAIL_CORNER_RADIUS = 4;

export type TgMessageBubbleProps = {
  /** Timeline message id — used for press-Y hit testing in the chat list. */
  messageId: string;
  body: string;
  timeLabel: string;
  mine: boolean;
  /** Outbound relay delivery state — ignored for incoming messages. */
  deliveryStatus?: DeliveryStatus | null;
  ephemeralLabel?: string | null;
  /** Global visual-protection force mask (capture / motion / background). */
  forceMasked?: boolean;
  /** Per-bubble hold-to-reveal (default on). */
  holdToReveal?: boolean;
};

function BubbleTail({ mine }: { mine: boolean }) {
  const fill = mine ? colors.bubbleOut : colors.bubbleIn;

  if (mine) {
    return (
      <Svg width={9} height={12} viewBox="0 0 9 12" style={styles.tailOut}>
        <Path d="M0 0C0 7 0 12 9 12C9 12 9 0 0 0Z" fill={fill} />
      </Svg>
    );
  }

  return (
    <Svg width={9} height={12} viewBox="0 0 9 12" style={styles.tailIn}>
      <Path d="M9 0C9 7 9 12 0 12C0 12 0 0 9 0Z" fill={fill} />
    </Svg>
  );
}

export function TgMessageBubble({
  messageId,
  body,
  timeLabel,
  mine,
  deliveryStatus = null,
  ephemeralLabel,
  forceMasked = false,
  holdToReveal = true,
}: TgMessageBubbleProps) {
  const bubbleColor = mine ? colors.bubbleOut : colors.bubbleIn;

  return (
    <HoldToRevealMessage
      messageId={messageId}
      enabled={holdToReveal}
      forceMasked={forceMasked}
      maskColor={bubbleColor}
      style={[styles.row, mine ? styles.rowOut : styles.rowIn]}
      contentContainerStyle={styles.bubbleSlot}
    >
      <View style={[styles.bubble, { backgroundColor: bubbleColor }, mine ? styles.bubbleOut : styles.bubbleIn]}>
        <Text selectable={false} style={[styles.body, noSelectTextStyle]}>
          {body}
        </Text>
        <View style={styles.meta}>
          {ephemeralLabel ? (
            <Text selectable={false} style={[styles.ephemeral, noSelectTextStyle]}>
              {ephemeralLabel}
            </Text>
          ) : null}
          <Text selectable={false} style={[styles.time, noSelectTextStyle]}>
            {timeLabel}
          </Text>
          {mine && deliveryStatus === 'delivered' ? (
            <CheckCheck size={14} strokeWidth={2.5} color={colors.primary} />
          ) : null}
          {mine && deliveryStatus === 'sent' ? (
            <Check size={14} strokeWidth={2.5} color={colors.textMuted} />
          ) : null}
        </View>
        <BubbleTail mine={mine} />
      </View>
    </HoldToRevealMessage>
  );
}

const styles = StyleSheet.create({
  row: {
    // Padding (not margin/gap) so the full-width row owns vertical space between
    // bubbles — opposite-side presses hit this row, not the neighbor below.
    width: '100%',
    alignSelf: 'stretch',
    paddingVertical: space.sm,
    paddingHorizontal: space.lg,
  },
  rowOut: {
    alignItems: 'flex-end',
  },
  rowIn: {
    alignItems: 'flex-start',
  },
  bubbleSlot: {
    maxWidth: '82%',
  },
  bubble: {
    paddingHorizontal: space.md,
    paddingTop: space.sm + 2,
    paddingBottom: 6,
    position: 'relative',
  },
  bubbleOut: {
    borderTopLeftRadius: BUBBLE_RADIUS,
    borderTopRightRadius: BUBBLE_RADIUS,
    borderBottomLeftRadius: BUBBLE_RADIUS,
    borderBottomRightRadius: TAIL_CORNER_RADIUS,
  },
  bubbleIn: {
    borderTopLeftRadius: BUBBLE_RADIUS,
    borderTopRightRadius: BUBBLE_RADIUS,
    borderBottomLeftRadius: TAIL_CORNER_RADIUS,
    borderBottomRightRadius: BUBBLE_RADIUS,
  },
  body: {
    color: colors.text,
    fontSize: typography.body,
    fontFamily: typography.fontFamily,
    lineHeight: 22,
  },
  meta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 4,
    marginTop: 4,
    alignSelf: 'flex-end',
  },
  time: {
    color: colors.textMuted,
    fontSize: 11,
    fontFamily: typography.fontFamily,
  },
  ephemeral: {
    color: colors.statusDanger,
    fontSize: 10,
    fontFamily: typography.fontFamilyMedium,
    marginRight: 4,
  },
  tailIn: {
    position: 'absolute',
    bottom: 0,
    left: -5,
  },
  tailOut: {
    position: 'absolute',
    bottom: 0,
    right: -5,
  },
});
