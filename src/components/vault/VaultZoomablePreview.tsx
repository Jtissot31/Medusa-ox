import { useEffect, useMemo, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

/** Match crop-editor ceiling; floor stays 1 so album swipe stays available. */
const ZOOM_MIN = 1;
const ZOOM_MAX = 4;
const DOUBLE_TAP_ZOOM = 2.5;
const SWIPE_THRESHOLD_PX = 64;
const RESET_MS = 180;

function clamp(n: number, min: number, max: number): number {
  'worklet';
  return Math.max(min, Math.min(max, n));
}

function maxPan(frame: number, scale: number): number {
  'worklet';
  return Math.max(0, (frame * scale - frame) / 2);
}

export type VaultZoomablePreviewProps = {
  /** Reset zoom when this identity changes (e.g. media uri / item id). */
  resetKey: string;
  width: number;
  height: number;
  onToggleChrome: () => void;
  onSwipeNext: () => void;
  onSwipePrev: () => void;
  /** Album swipe when scale ≈ 1 (disable for video — edge strips handle it). */
  enableAlbumSwipe?: boolean;
  /** Single-tap toggles chrome (disable when a separate tap zone is used). */
  enableChromeTap?: boolean;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityRole?: 'image' | 'none';
};

/**
 * Fullscreen vault preview: pinch + pan (scale 1..4), double-tap reset / zoom,
 * album swipe only while at scale ≈ 1. Toolbar stays outside this tree.
 */
export function VaultZoomablePreview({
  resetKey,
  width,
  height,
  onToggleChrome,
  onSwipeNext,
  onSwipePrev,
  enableAlbumSwipe = true,
  enableChromeTap = true,
  style,
  children,
  accessibilityLabel,
  accessibilityHint,
  accessibilityRole = 'image',
}: VaultZoomablePreviewProps) {
  const scale = useSharedValue(1);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const savedScale = useSharedValue(1);
  const savedTX = useSharedValue(0);
  const savedTY = useSharedValue(0);
  const pinchOriginX = useSharedValue(0);
  const pinchOriginY = useSharedValue(0);
  const frameW = useSharedValue(width);
  const frameH = useSharedValue(height);

  useEffect(() => {
    frameW.value = width;
    frameH.value = height;
  }, [frameH, frameW, height, width]);

  useEffect(() => {
    scale.value = 1;
    translateX.value = 0;
    translateY.value = 0;
    savedScale.value = 1;
    savedTX.value = 0;
    savedTY.value = 0;
  }, [resetKey, savedScale, savedTX, savedTY, scale, translateX, translateY]);

  const pinchGesture = useMemo(
    () =>
      Gesture.Pinch()
        .onBegin((e) => {
          savedScale.value = scale.value;
          savedTX.value = translateX.value;
          savedTY.value = translateY.value;
          pinchOriginX.value = e.focalX;
          pinchOriginY.value = e.focalY;
        })
        .onUpdate((e) => {
          const next = clamp(savedScale.value * e.scale, ZOOM_MIN, ZOOM_MAX);
          const ratio = next / savedScale.value;
          const focalX = pinchOriginX.value - frameW.value / 2;
          const focalY = pinchOriginY.value - frameH.value / 2;
          const rawX = focalX - (focalX - savedTX.value) * ratio;
          const rawY = focalY - (focalY - savedTY.value) * ratio;
          const boundX = maxPan(frameW.value, next);
          const boundY = maxPan(frameH.value, next);
          scale.value = next;
          translateX.value = clamp(rawX, -boundX, boundX);
          translateY.value = clamp(rawY, -boundY, boundY);
        })
        .onEnd(() => {
          if (scale.value <= 1.01) {
            scale.value = withTiming(1, { duration: RESET_MS });
            translateX.value = withTiming(0, { duration: RESET_MS });
            translateY.value = withTiming(0, { duration: RESET_MS });
          }
        }),
    [
      frameH,
      frameW,
      pinchOriginX,
      pinchOriginY,
      savedScale,
      savedTX,
      savedTY,
      scale,
      translateX,
      translateY,
    ],
  );

  const imagePanGesture = useMemo(
    () =>
      Gesture.Pan()
        .manualActivation(true)
        .onTouchesMove((_e, state) => {
          if (scale.value > 1.01) {
            state.activate();
          } else {
            state.fail();
          }
        })
        .onBegin(() => {
          savedTX.value = translateX.value;
          savedTY.value = translateY.value;
        })
        .onUpdate((e) => {
          const boundX = maxPan(frameW.value, scale.value);
          const boundY = maxPan(frameH.value, scale.value);
          translateX.value = clamp(savedTX.value + e.translationX, -boundX, boundX);
          translateY.value = clamp(savedTY.value + e.translationY, -boundY, boundY);
        }),
    [frameH, frameW, savedTX, savedTY, scale, translateX, translateY],
  );

  const albumSwipeGesture = useMemo(() => {
    if (!enableAlbumSwipe) {
      return Gesture.Pan().enabled(false);
    }
    return Gesture.Pan()
      .manualActivation(true)
      .onTouchesMove((_e, state) => {
        if (scale.value <= 1.01) {
          state.activate();
        } else {
          state.fail();
        }
      })
      .activeOffsetX([-28, 28])
      .failOffsetY([-24, 24])
      .onEnd((e) => {
        'worklet';
        const { translationX, translationY } = e;
        if (Math.abs(translationX) < SWIPE_THRESHOLD_PX) {
          return;
        }
        if (Math.abs(translationX) <= Math.abs(translationY) * 1.2) {
          return;
        }
        if (translationX < 0) {
          runOnJS(onSwipeNext)();
        } else {
          runOnJS(onSwipePrev)();
        }
      });
  }, [enableAlbumSwipe, onSwipeNext, onSwipePrev, scale]);

  const doubleTapGesture = useMemo(
    () =>
      Gesture.Tap()
        .numberOfTaps(2)
        .maxDuration(250)
        .onEnd((e) => {
          'worklet';
          if (scale.value > 1.01) {
            scale.value = withTiming(1, { duration: RESET_MS });
            translateX.value = withTiming(0, { duration: RESET_MS });
            translateY.value = withTiming(0, { duration: RESET_MS });
            return;
          }
          const next = DOUBLE_TAP_ZOOM;
          const focalX = e.x - frameW.value / 2;
          const focalY = e.y - frameH.value / 2;
          const rawX = focalX - focalX * next;
          const rawY = focalY - focalY * next;
          const boundX = maxPan(frameW.value, next);
          const boundY = maxPan(frameH.value, next);
          scale.value = withTiming(next, { duration: RESET_MS });
          translateX.value = withTiming(clamp(rawX, -boundX, boundX), {
            duration: RESET_MS,
          });
          translateY.value = withTiming(clamp(rawY, -boundY, boundY), {
            duration: RESET_MS,
          });
        }),
    [frameH, frameW, scale, translateX, translateY],
  );

  const singleTapGesture = useMemo(() => {
    if (!enableChromeTap) {
      return Gesture.Tap().enabled(false);
    }
    return Gesture.Tap().onEnd(() => {
      'worklet';
      runOnJS(onToggleChrome)();
    });
  }, [enableChromeTap, onToggleChrome]);

  const composed = useMemo(
    () =>
      Gesture.Simultaneous(
        pinchGesture,
        imagePanGesture,
        albumSwipeGesture,
        Gesture.Exclusive(doubleTapGesture, singleTapGesture),
      ),
    [
      albumSwipeGesture,
      doubleTapGesture,
      imagePanGesture,
      pinchGesture,
      singleTapGesture,
    ],
  );

  const mediaStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      { scale: scale.value },
    ],
  }));

  return (
    <GestureDetector gesture={composed}>
      <View
        style={[styles.root, { width, height }, style]}
        accessibilityLabel={accessibilityLabel}
        accessibilityHint={accessibilityHint}
        accessibilityRole={accessibilityRole === 'none' ? undefined : accessibilityRole}
      >
        <Animated.View style={[styles.media, mediaStyle]}>{children}</Animated.View>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  root: {
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
  },
  media: {
    width: '100%',
    height: '100%',
  },
});
