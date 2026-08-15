import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
} from 'react';
import {
  Platform,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  runOnJS,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';

import { radius } from '../../constants/theme';

export const REVEAL_MS = 140;
/** Spec: re-mask in <50ms on finger up. */
export const MASK_MS = 40;
/**
 * Finger travel beyond this cancels reveal and yields to scroll.
 * Keep small (8–12) so a deliberate stationary press still works.
 */
export const REVEAL_MOVE_SLOP_PX = 10;
/**
 * Extra vertical px around each registered row band when using list-level
 * Y hit-testing. Fat-finger misses + residual gaps; nearest center wins overlaps.
 */
export const REVEAL_HIT_BAND_SLOP_PX = 24;
/** Brief arm delay so a scroll flick never flashes content. */
export const REVEAL_ARM_MS = 45;

export type ChatViewportRevealContextValue = {
  /** Message id currently targeted for reveal; empty = none. */
  revealedMessageId: SharedValue<string>;
  /** 0 = masked, 1 = revealed (only the targeted message reads this). */
  revealProgress: SharedValue<number>;
  /**
   * Optional: register full-width rows for list-level press-Y hit testing.
   * Prefer per-row gestures (default under this context); registration is for
   * fallback / tests only.
   */
  registerBubble?: (id: string, view: View | null) => void;
};

/**
 * Chat-list reveal: each message row owns its full-width hit target.
 * Provided by ConversationDetailScreen while browsing the thread.
 */
export const ChatViewportRevealContext =
  createContext<ChatViewportRevealContextValue | null>(null);

export type HoldToRevealMessageProps = {
  children: ReactNode;
  /** Timeline message id — required under ChatViewportRevealContext. */
  messageId?: string;
  /** When true, hold cannot reveal (global capture / motion / background). */
  forceMasked?: boolean;
  enabled?: boolean;
  /** Optional secondary long-hold (e.g. report) after content is revealed. */
  onLongPressAction?: () => void;
  /** Full-row layout styles (width, padding, alignItems). */
  style?: StyleProp<ViewStyle>;
  /** Styles for the bubble slot that receives the blank mask overlay. */
  contentContainerStyle?: StyleProp<ViewStyle>;
  /**
   * Solid fill matching the bubble chrome so masked state looks like an empty
   * bubble, not a hole into the chat background.
   */
  maskColor: string;
  testID?: string;
};

function remaskValue(target: SharedValue<number>) {
  'worklet';
  cancelAnimation(target);
  target.value = withTiming(0, { duration: MASK_MS });
}

function armRevealValue(target: SharedValue<number>) {
  'worklet';
  cancelAnimation(target);
  target.value = withDelay(
    REVEAL_ARM_MS,
    withTiming(1, { duration: REVEAL_MS }),
  );
}

function clearReveal(
  revealProgress: SharedValue<number>,
  revealedMessageId: SharedValue<string>,
) {
  'worklet';
  revealedMessageId.value = '';
  remaskValue(revealProgress);
}

type WindowBand = { y: number; h: number };

/**
 * Read view window Y/height in the same coordinate space as RNGH `absoluteY`
 * (viewport / client coords). On web, `measureInWindow` is deferred via
 * setTimeout — use sync `getBoundingClientRect` instead.
 */
function readViewWindowBand(view: View): WindowBand | null {
  if (Platform.OS === 'web') {
    const node = view as unknown as {
      getBoundingClientRect?: () => { top: number; height: number };
    };
    if (typeof node.getBoundingClientRect === 'function') {
      const rect = node.getBoundingClientRect();
      return { y: rect.top, h: rect.height };
    }
  }
  return null;
}

/**
 * Press-to-reveal that yields to Native scroll: movement past
 * {@link REVEAL_MOVE_SLOP_PX} fails the gesture, remasks, and does not capture pan.
 * Compose with `Gesture.Native()` via Simultaneous so FlatList keeps scrolling.
 *
 * Prefer per-row gestures under {@link ChatViewportRevealContext}. This list-level
 * helper remains for fallback hit-testing via {@link armViewportRevealAtY}.
 */
export function createViewportRevealGesture(
  opts: {
    revealProgress: SharedValue<number>;
    revealedMessageId: SharedValue<string>;
    startX: SharedValue<number>;
    startY: SharedValue<number>;
    armed: SharedValue<number>;
    /** 1 = allow reveal, 0 = blocked (e.g. global force-mask). */
    enabled: SharedValue<number>;
    /**
     * JS: resolve which row owns this press.
     * Prefer passing gesture-local Y (`touch.y`) plus a list host ref into
     * {@link armViewportRevealAtY}; absoluteY alone is fragile across web/native.
     */
    onPressY: (pressY: number, pressLocalY: number) => void;
  },
) {
  const slop2 = REVEAL_MOVE_SLOP_PX * REVEAL_MOVE_SLOP_PX;
  const { revealProgress, revealedMessageId } = opts;

  const revealPress = Gesture.Manual()
    .shouldCancelWhenOutside(false)
    // Let the list keep receiving touches (keyboardDismissMode / scroll).
    .cancelsTouchesInView(false)
    .onTouchesDown((e, state) => {
      'worklet';
      if (!opts.enabled.value) {
        state.fail();
        return;
      }
      const t = e.allTouches[0];
      if (!t) {
        state.fail();
        return;
      }
      opts.startX.value = t.absoluteX;
      opts.startY.value = t.absoluteY;
      opts.armed.value = 1;
      state.begin();
      state.activate();
      runOnJS(opts.onPressY)(t.absoluteY, t.y);
    })
    .onTouchesMove((e, state) => {
      'worklet';
      if (!opts.armed.value) {
        return;
      }
      const t = e.allTouches[0];
      if (!t) {
        return;
      }
      const dx = t.absoluteX - opts.startX.value;
      const dy = t.absoluteY - opts.startY.value;
      if (dx * dx + dy * dy > slop2) {
        opts.armed.value = 0;
        clearReveal(revealProgress, revealedMessageId);
        state.fail();
      }
    })
    .onTouchesUp((_e, state) => {
      'worklet';
      opts.armed.value = 0;
      clearReveal(revealProgress, revealedMessageId);
      state.end();
    })
    .onTouchesCancelled((_e, state) => {
      'worklet';
      opts.armed.value = 0;
      clearReveal(revealProgress, revealedMessageId);
      state.fail();
    })
    .onFinalize(() => {
      'worklet';
      opts.armed.value = 0;
      clearReveal(revealProgress, revealedMessageId);
    });

  // Native scroll wins vertical pans; reveal only survives near-stationary press.
  return Gesture.Simultaneous(revealPress, Gesture.Native());
}

/** Remask from JS (e.g. onScrollBeginDrag) — belt-and-suspenders vs scroll. */
export function remaskViewportReveal(
  revealProgress: SharedValue<number>,
  revealedMessageId: SharedValue<string>,
) {
  cancelAnimation(revealProgress);
  revealProgress.value = withTiming(0, { duration: MASK_MS });
  revealedMessageId.value = '';
}

/**
 * Resolve which registered full-width row matches press Y, then arm reveal.
 * Uses list-local coordinates when `listHost` is provided (pressLocalY + host
 * window origin) so web/native absoluteY quirks cannot shift hits downward.
 * Nearest vertical center wins within an expanded band.
 */
export function armViewportRevealAtY(
  pressY: number,
  deps: {
    bubbleRefs: Map<string, View>;
    armed: SharedValue<number>;
    revealedMessageId: SharedValue<string>;
    revealProgress: SharedValue<number>;
    /** GestureDetector / list wrapper — enables local-Y hit testing. */
    listHost?: View | null;
    /** Touch Y relative to listHost (RNGH `touch.y`). Preferred over pressY. */
    pressLocalY?: number;
  },
) {
  const entries = [...deps.bubbleRefs.entries()];
  if (entries.length === 0) {
    return;
  }

  type Band = { id: string; y: number; h: number };
  const bands: Band[] = [];

  const finish = (pressLocal: number) => {
    if (!deps.armed.value) {
      return;
    }

    const slop = REVEAL_HIT_BAND_SLOP_PX;
    let hitId = '';
    let bestScore = Infinity;

    for (const { id, y, h } of bands) {
      if (h <= 0) {
        continue;
      }
      const center = y + h / 2;
      const centerDist = Math.abs(pressLocal - center);
      // Own the vertical span of the row plus generous slop; overlaps → nearest center.
      const maxDist = h / 2 + slop;
      if (centerDist > maxDist) {
        continue;
      }
      if (centerDist < bestScore) {
        bestScore = centerDist;
        hitId = id;
      }
    }

    deps.revealedMessageId.value = hitId;
    if (hitId) {
      cancelAnimation(deps.revealProgress);
      deps.revealProgress.value = withDelay(
        REVEAL_ARM_MS,
        withTiming(1, { duration: REVEAL_MS }),
      );
    } else {
      remaskViewportReveal(deps.revealProgress, deps.revealedMessageId);
    }
  };

  const pushBand = (id: string, y: number, h: number) => {
    bands.push({ id, y, h });
  };

  const host = deps.listHost ?? null;
  const hostSync = host ? readViewWindowBand(host) : null;
  const useLocal =
    typeof deps.pressLocalY === 'number' && (hostSync != null || host != null);
  const pressLocalFallback = deps.pressLocalY;

  // Fast sync path (web): getBoundingClientRect matches RNGH clientY / local Y.
  if (Platform.OS === 'web') {
    const hostY = hostSync?.y ?? 0;
    for (const [id, view] of entries) {
      const band = readViewWindowBand(view);
      if (!band) {
        continue;
      }
      pushBand(id, useLocal ? band.y - hostY : band.y, band.h);
    }
    const pressLocal = useLocal
      ? (pressLocalFallback as number)
      : pressY;
    finish(pressLocal);
    return;
  }

  // Native: measure host + rows in the same window space, then compare local Y.
  const runNative = (hostY: number) => {
    let pending = entries.length;
    for (const [id, view] of entries) {
      view.measureInWindow((_x, y, _w, h) => {
        pushBand(id, useLocal ? y - hostY : y, h);
        pending -= 1;
        if (pending === 0) {
          finish(useLocal ? (pressLocalFallback as number) : pressY);
        }
      });
    }
  };

  if (host && useLocal) {
    host.measureInWindow((_x, hostY) => {
      runNative(hostY);
    });
  } else {
    runNative(0);
  }
}

/**
 * Continuous masking: bubble chrome stays visible; text/media stay blank until
 * revealed. Under `ChatViewportRevealContext`, each full-width row owns its
 * press target (left AND right of the bubble) — native hit-testing picks the
 * row, so opposite-side presses cannot jump to the message below.
 */
export function HoldToRevealMessage({
  children,
  messageId,
  forceMasked = false,
  enabled = true,
  onLongPressAction,
  style,
  contentContainerStyle,
  maskColor,
  testID,
}: HoldToRevealMessageProps) {
  const viewportRevealCtx = useContext(ChatViewportRevealContext);
  const useViewportReveal = viewportRevealCtx != null;

  const inactiveId = useSharedValue('');
  const inactiveProgress = useSharedValue(0);
  /** Local reveal progress: 1 = shown, 0 = masked. */
  const localReveal = useSharedValue(0);
  const force = useSharedValue(forceMasked ? 1 : 0);
  const localEnabled = useSharedValue(enabled && !forceMasked ? 1 : 0);
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const armed = useSharedValue(0);

  const registerBubble = viewportRevealCtx?.registerBubble;
  const revealedMessageId =
    viewportRevealCtx?.revealedMessageId ?? inactiveId;
  const revealProgress = viewportRevealCtx?.revealProgress ?? inactiveProgress;
  const targetIdSv = useSharedValue(messageId ?? '');

  const setRowRef = useCallback(
    (node: View | null) => {
      if (messageId && registerBubble) {
        registerBubble(messageId, node);
      }
    },
    [messageId, registerBubble],
  );

  useEffect(() => {
    targetIdSv.value = messageId ?? '';
  }, [messageId, targetIdSv]);

  useEffect(() => {
    return () => {
      if (messageId && registerBubble) {
        registerBubble(messageId, null);
      }
    };
  }, [messageId, registerBubble]);

  useEffect(() => {
    force.value = forceMasked ? 1 : 0;
    localEnabled.value = enabled && !forceMasked ? 1 : 0;
    if (forceMasked) {
      armed.value = 0;
      remaskValue(localReveal);
      if (useViewportReveal) {
        remaskViewportReveal(revealProgress, revealedMessageId);
      }
    }
  }, [
    forceMasked,
    enabled,
    force,
    localEnabled,
    localReveal,
    armed,
    useViewportReveal,
    revealedMessageId,
    revealProgress,
  ]);

  const fireLongPress = () => {
    onLongPressAction?.();
  };

  /** Per-row viewport reveal: this row's id only — no Y→message mapping. */
  const viewportRowGesture = useMemo(() => {
    const slop2 = REVEAL_MOVE_SLOP_PX * REVEAL_MOVE_SLOP_PX;
    return Gesture.Manual()
      .enabled(
        enabled && !forceMasked && useViewportReveal && Boolean(messageId),
      )
      .shouldCancelWhenOutside(false)
      .cancelsTouchesInView(false)
      .onTouchesDown((e, state) => {
        'worklet';
        if (!localEnabled.value || force.value || !targetIdSv.value) {
          state.fail();
          return;
        }
        const t = e.allTouches[0];
        if (!t) {
          state.fail();
          return;
        }
        startX.value = t.absoluteX;
        startY.value = t.absoluteY;
        armed.value = 1;
        state.begin();
        state.activate();
        revealedMessageId.value = targetIdSv.value;
        armRevealValue(revealProgress);
      })
      .onTouchesMove((e, state) => {
        'worklet';
        if (!armed.value) {
          return;
        }
        const t = e.allTouches[0];
        if (!t) {
          return;
        }
        const dx = t.absoluteX - startX.value;
        const dy = t.absoluteY - startY.value;
        if (dx * dx + dy * dy > slop2) {
          armed.value = 0;
          clearReveal(revealProgress, revealedMessageId);
          state.fail();
        }
      })
      .onTouchesUp((_e, state) => {
        'worklet';
        armed.value = 0;
        clearReveal(revealProgress, revealedMessageId);
        state.end();
      })
      .onTouchesCancelled((_e, state) => {
        'worklet';
        armed.value = 0;
        clearReveal(revealProgress, revealedMessageId);
        state.fail();
      })
      .onFinalize(() => {
        'worklet';
        armed.value = 0;
        clearReveal(revealProgress, revealedMessageId);
      });
  }, [
    enabled,
    forceMasked,
    useViewportReveal,
    messageId,
    localEnabled,
    force,
    startX,
    startY,
    armed,
    targetIdSv,
    revealedMessageId,
    revealProgress,
  ]);

  /** Per-bubble fallback when not under a chat list provider. */
  const revealGesture = useMemo(() => {
    const slop2 = REVEAL_MOVE_SLOP_PX * REVEAL_MOVE_SLOP_PX;
    return Gesture.Manual()
      .enabled(enabled && !forceMasked && !useViewportReveal)
      .shouldCancelWhenOutside(false)
      .cancelsTouchesInView(false)
      .onTouchesDown((e, state) => {
        'worklet';
        if (!localEnabled.value || force.value) {
          state.fail();
          return;
        }
        const t = e.allTouches[0];
        if (!t) {
          state.fail();
          return;
        }
        startX.value = t.absoluteX;
        startY.value = t.absoluteY;
        armed.value = 1;
        state.begin();
        state.activate();
        armRevealValue(localReveal);
      })
      .onTouchesMove((e, state) => {
        'worklet';
        if (!armed.value) {
          return;
        }
        const t = e.allTouches[0];
        if (!t) {
          return;
        }
        const dx = t.absoluteX - startX.value;
        const dy = t.absoluteY - startY.value;
        if (dx * dx + dy * dy > slop2) {
          armed.value = 0;
          remaskValue(localReveal);
          state.fail();
        }
      })
      .onTouchesUp((_e, state) => {
        'worklet';
        armed.value = 0;
        remaskValue(localReveal);
        state.end();
      })
      .onTouchesCancelled((_e, state) => {
        'worklet';
        armed.value = 0;
        remaskValue(localReveal);
        state.fail();
      })
      .onFinalize(() => {
        'worklet';
        armed.value = 0;
        remaskValue(localReveal);
      });
  }, [
    enabled,
    forceMasked,
    useViewportReveal,
    localEnabled,
    force,
    startX,
    startY,
    armed,
    localReveal,
  ]);

  const actionGesture = Gesture.LongPress()
    .minDuration(720)
    .maxDistance(REVEAL_MOVE_SLOP_PX)
    .enabled(enabled && Boolean(onLongPressAction) && !forceMasked)
    .onStart(() => {
      'worklet';
      runOnJS(fireLongPress)();
    });

  const composed = useViewportReveal
    ? Gesture.Simultaneous(
        viewportRowGesture,
        actionGesture,
        Gesture.Native(),
      )
    : Gesture.Simultaneous(revealGesture, actionGesture, Gesture.Native());

  const contentStyle = useAnimatedStyle(() => {
    if (force.value) {
      return { opacity: 0 };
    }
    if (useViewportReveal) {
      const matched =
        targetIdSv.value.length > 0 &&
        revealedMessageId.value === targetIdSv.value;
      const m = matched ? 1 - revealProgress.value : 1;
      return { opacity: 1 - m };
    }
    return { opacity: localReveal.value };
  });

  const coverStyle = useAnimatedStyle(() => {
    if (force.value) {
      return { opacity: 1 };
    }
    if (useViewportReveal) {
      const matched =
        targetIdSv.value.length > 0 &&
        revealedMessageId.value === targetIdSv.value;
      const m = matched ? 1 - revealProgress.value : 1;
      return { opacity: m };
    }
    return { opacity: 1 - localReveal.value };
  });

  const body = (
    <View style={[styles.bubbleSlot, contentContainerStyle]}>
      <Animated.View style={contentStyle} pointerEvents="box-none">
        {children}
      </Animated.View>
      <Animated.View
        pointerEvents="none"
        style={[styles.cover, { backgroundColor: maskColor }, coverStyle]}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      />
    </View>
  );

  if (!enabled) {
    return (
      <View style={style}>
        <View style={contentContainerStyle}>{children}</View>
      </View>
    );
  }

  const row = (
    <View
      ref={setRowRef}
      style={[styles.hitRow, style]}
      collapsable={false}
      testID={testID}
    >
      {/* Full-bleed scaffold so the row layout box stays full-width for hits. */}
      <View style={styles.hitFill} pointerEvents="none" />
      {body}
    </View>
  );

  return <GestureDetector gesture={composed}>{row}</GestureDetector>;
}

const styles = StyleSheet.create({
  hitRow: {
    width: '100%',
    minWidth: '100%',
    alignSelf: 'stretch',
    position: 'relative',
  },
  /** Ensures the row layout box stays full-width even when the bubble is narrow. */
  hitFill: {
    ...StyleSheet.absoluteFillObject,
  },
  bubbleSlot: {
    position: 'relative',
    overflow: 'hidden',
    borderRadius: radius.md,
  },
  cover: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: radius.md,
  },
});
