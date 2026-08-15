import * as ImageManipulator from 'expo-image-manipulator';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from 'react';
import {
  ActivityIndicator,
  Image,
  LayoutChangeEvent,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';

import { colors, space, typography } from '../../constants/theme';
import { base64ToBytes } from '../../crypto/bytes';
import { secureWipePath } from '../../vault/sanitize/secureWipe';

export type VaultCropEditorHandle = {
  zoomIn: () => void;
  zoomOut: () => void;
  reset: () => void;
  confirm: () => Promise<void>;
};

export type VaultCropEditorProps = {
  visible: boolean;
  sourceUri: string | null;
  mimeType: string;
  /** Bottom inset reserved for the liquid-glass crop toolbar. */
  bottomReserve: number;
  topReserve: number;
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
  onError: (message: string | null) => void;
  /** Cropped JPEG/PNG bytes — caller re-seals + wipes via VaultImportDispatcher. */
  onConfirm: (bytes: Uint8Array, mimeType: string) => Promise<void>;
  /** Imperative API for the contextual toolbar. */
  editorRef: MutableRefObject<VaultCropEditorHandle | null>;
};

type Size = { w: number; h: number };
type Rect = { x: number; y: number; w: number; h: number };
type Corner = 'nw' | 'ne' | 'sw' | 'se';

const MIN_CROP_PX = 48;
const HANDLE = 22;
/** Absolute floor — real min is dynamic so the image always covers the crop. */
const ZOOM_FLOOR = 0.05;
const ZOOM_MAX = 8;
const ZOOM_STEP = 0.25;

const AnimatedImage = Animated.createAnimatedComponent(Image);

function clamp(n: number, min: number, max: number): number {
  'worklet';
  return Math.max(min, Math.min(max, n));
}

function fitScale(boxW: number, boxH: number, natW: number, natH: number): number {
  'worklet';
  if (natW <= 0 || natH <= 0 || boxW <= 0 || boxH <= 0) {
    return 1;
  }
  return Math.min(boxW / natW, boxH / natH);
}

function baseSize(
  boxW: number,
  boxH: number,
  natW: number,
  natH: number,
): Size {
  'worklet';
  const fit = fitScale(boxW, boxH, natW, natH);
  return { w: natW * fit, h: natH * fit };
}

/** Smallest zoom where the displayed image still covers the crop rect. */
function minZoomForCrop(
  boxW: number,
  boxH: number,
  natW: number,
  natH: number,
  cropW: number,
  cropH: number,
): number {
  'worklet';
  const base = baseSize(boxW, boxH, natW, natH);
  if (base.w <= 0 || base.h <= 0) {
    return 1;
  }
  return Math.max(ZOOM_FLOOR, cropW / base.w, cropH / base.h);
}

function imageRect(
  boxW: number,
  boxH: number,
  natW: number,
  natH: number,
  zoom: number,
  panX: number,
  panY: number,
): Rect {
  'worklet';
  const base = baseSize(boxW, boxH, natW, natH);
  const w = base.w * zoom;
  const h = base.h * zoom;
  return {
    x: (boxW - w) / 2 + panX,
    y: (boxH - h) / 2 + panY,
    w,
    h,
  };
}

/**
 * Keep the crop fully inside the scaled image (gallery: image moves under frame).
 */
function clampPanToCoverCrop(
  boxW: number,
  boxH: number,
  natW: number,
  natH: number,
  zoom: number,
  panX: number,
  panY: number,
  cropX: number,
  cropY: number,
  cropW: number,
  cropH: number,
): { panX: number; panY: number } {
  'worklet';
  const base = baseSize(boxW, boxH, natW, natH);
  const displayW = base.w * zoom;
  const displayH = base.h * zoom;
  const minPanX = cropX + cropW - (boxW - displayW) / 2 - displayW;
  const maxPanX = cropX - (boxW - displayW) / 2;
  const minPanY = cropY + cropH - (boxH - displayH) / 2 - displayH;
  const maxPanY = cropY - (boxH - displayH) / 2;
  return {
    panX: clamp(panX, Math.min(minPanX, maxPanX), Math.max(minPanX, maxPanX)),
    panY: clamp(panY, Math.min(minPanY, maxPanY), Math.max(minPanY, maxPanY)),
  };
}

function defaultCrop(box: Size, img: Rect): Rect {
  const inset = 0.1;
  const raw: Rect = {
    x: img.x + img.w * inset,
    y: img.y + img.h * inset,
    w: img.w * (1 - inset * 2),
    h: img.h * (1 - inset * 2),
  };
  return clampCropToStage(raw, box);
}

function clampCropToStage(crop: Rect, box: Size): Rect {
  const w = clamp(crop.w, MIN_CROP_PX, box.w);
  const h = clamp(crop.h, MIN_CROP_PX, box.h);
  const x = clamp(crop.x, 0, box.w - w);
  const y = clamp(crop.y, 0, box.h - h);
  return { x, y, w, h };
}

/**
 * In-viewer free-ratio crop: fixed overlay + corner handles, Reanimated
 * pinch/pan of the image underneath, then ImageManipulator crop → caller
 * re-seals through VaultImportDispatcher (sanitize fail-closed).
 */
export function VaultCropEditor({
  visible,
  sourceUri,
  mimeType,
  bottomReserve,
  topReserve,
  busy,
  onBusyChange,
  onError,
  onConfirm,
  editorRef,
}: VaultCropEditorProps) {
  const [box, setBox] = useState<Size>({ w: 0, h: 0 });
  const [natural, setNatural] = useState<Size | null>(null);
  const [crop, setCrop] = useState<Rect | null>(null);

  const cropRef = useRef<Rect | null>(null);
  const boxRef = useRef(box);
  const naturalRef = useRef(natural);

  const zoom = useSharedValue(1);
  const panX = useSharedValue(0);
  const panY = useSharedValue(0);

  const savedZoom = useSharedValue(1);
  const savedPanX = useSharedValue(0);
  const savedPanY = useSharedValue(0);

  const boxW = useSharedValue(0);
  const boxH = useSharedValue(0);
  const natW = useSharedValue(0);
  const natH = useSharedValue(0);
  const cropXSv = useSharedValue(0);
  const cropYSv = useSharedValue(0);
  const cropWSv = useSharedValue(0);
  const cropHSv = useSharedValue(0);

  useEffect(() => {
    cropRef.current = crop;
    if (crop) {
      cropXSv.value = crop.x;
      cropYSv.value = crop.y;
      cropWSv.value = crop.w;
      cropHSv.value = crop.h;
    }
  }, [crop, cropHSv, cropWSv, cropXSv, cropYSv]);

  useEffect(() => {
    boxRef.current = box;
    boxW.value = box.w;
    boxH.value = box.h;
  }, [box, boxH, boxW]);

  useEffect(() => {
    naturalRef.current = natural;
    if (natural) {
      natW.value = natural.w;
      natH.value = natural.h;
    }
  }, [natH, natW, natural]);

  const resetTransform = useCallback(() => {
    zoom.value = 1;
    panX.value = 0;
    panY.value = 0;
  }, [panX, panY, zoom]);

  const resetState = useCallback(() => {
    resetTransform();
    setCrop(null);
    onError(null);
  }, [onError, resetTransform]);

  useEffect(() => {
    if (!visible || !sourceUri) {
      setNatural(null);
      resetState();
      return;
    }
    resetState();
    Image.getSize(
      sourceUri,
      (w, h) => setNatural({ w, h }),
      () => onError('Impossible de lire les dimensions.'),
    );
  }, [visible, sourceUri, resetState, onError]);

  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setBox({ w: width, h: height });
  }, []);

  const applyZoomAtFocal = useCallback(
    (nextZoom: number, focalX: number, focalY: number) => {
      const nat = naturalRef.current;
      const b = boxRef.current;
      const c = cropRef.current;
      if (!nat || !c || b.w <= 0) {
        return;
      }
      const zMin = minZoomForCrop(b.w, b.h, nat.w, nat.h, c.w, c.h);
      const z0 = zoom.value;
      const z1 = clamp(nextZoom, zMin, ZOOM_MAX);
      const old = imageRect(b.w, b.h, nat.w, nat.h, z0, panX.value, panY.value);
      const fracX = old.w > 0 ? (focalX - old.x) / old.w : 0.5;
      const fracY = old.h > 0 ? (focalY - old.y) / old.h : 0.5;
      const neu = imageRect(b.w, b.h, nat.w, nat.h, z1, 0, 0);
      const targetX = focalX - fracX * neu.w;
      const targetY = focalY - fracY * neu.h;
      const rawPanX = targetX - (b.w - neu.w) / 2;
      const rawPanY = targetY - (b.h - neu.h) / 2;
      const clamped = clampPanToCoverCrop(
        b.w,
        b.h,
        nat.w,
        nat.h,
        z1,
        rawPanX,
        rawPanY,
        c.x,
        c.y,
        c.w,
        c.h,
      );
      zoom.value = z1;
      panX.value = clamped.panX;
      panY.value = clamped.panY;
    },
    [panX, panY, zoom],
  );

  const ensureImageCoversCrop = useCallback(
    (nextCrop: Rect) => {
      const nat = naturalRef.current;
      const b = boxRef.current;
      if (!nat || b.w <= 0) {
        return;
      }
      const zMin = minZoomForCrop(b.w, b.h, nat.w, nat.h, nextCrop.w, nextCrop.h);
      const z = Math.max(zoom.value, zMin);
      const clamped = clampPanToCoverCrop(
        b.w,
        b.h,
        nat.w,
        nat.h,
        z,
        panX.value,
        panY.value,
        nextCrop.x,
        nextCrop.y,
        nextCrop.w,
        nextCrop.h,
      );
      zoom.value = z;
      panX.value = clamped.panX;
      panY.value = clamped.panY;
    },
    [panX, panY, zoom],
  );

  /** Seed / clamp fixed crop when stage or natural size is known (do not track zoom). */
  useEffect(() => {
    if (!natural || box.w <= 0 || box.h <= 0) {
      return;
    }
    setCrop((prev) => {
      if (!prev) {
        return defaultCrop(
          box,
          imageRect(box.w, box.h, natural.w, natural.h, 1, 0, 0),
        );
      }
      return clampCropToStage(prev, box);
    });
  }, [natural, box]);

  useEffect(() => {
    if (!crop || !natural || box.w <= 0) {
      return;
    }
    ensureImageCoversCrop(crop);
  }, [crop, natural, box, ensureImageCoversCrop]);

  const zoomIn = useCallback(() => {
    const c = cropRef.current;
    const b = boxRef.current;
    if (!c || b.w <= 0) {
      return;
    }
    applyZoomAtFocal(zoom.value + ZOOM_STEP, c.x + c.w / 2, c.y + c.h / 2);
  }, [applyZoomAtFocal, zoom]);

  const zoomOut = useCallback(() => {
    const c = cropRef.current;
    const b = boxRef.current;
    if (!c || b.w <= 0) {
      return;
    }
    applyZoomAtFocal(zoom.value - ZOOM_STEP, c.x + c.w / 2, c.y + c.h / 2);
  }, [applyZoomAtFocal, zoom]);

  const reset = useCallback(() => {
    const nat = naturalRef.current;
    const b = boxRef.current;
    if (!nat || b.w <= 0) {
      resetState();
      return;
    }
    resetTransform();
    const img = imageRect(b.w, b.h, nat.w, nat.h, 1, 0, 0);
    setCrop(defaultCrop(b, img));
    onError(null);
  }, [onError, resetState, resetTransform]);

  const confirm = useCallback(async () => {
    const nat = naturalRef.current;
    const b = boxRef.current;
    const c = cropRef.current;
    if (!sourceUri || !nat || !c || busy || b.w <= 0) {
      return;
    }
    onBusyChange(true);
    onError(null);
    let manipulatorUri: string | undefined;
    try {
      const z = zoom.value;
      const px = panX.value;
      const py = panY.value;
      const lay = imageRect(b.w, b.h, nat.w, nat.h, z, px, py);

      const originX = ((c.x - lay.x) / lay.w) * nat.w;
      const originY = ((c.y - lay.y) / lay.h) * nat.h;
      const width = (c.w / lay.w) * nat.w;
      const height = (c.h / lay.h) * nat.h;

      const ox = clamp(Math.round(originX), 0, nat.w - 1);
      const oy = clamp(Math.round(originY), 0, nat.h - 1);
      const cw = clamp(Math.round(width), 1, nat.w - ox);
      const ch = clamp(Math.round(height), 1, nat.h - oy);

      const png = mimeType.includes('png');
      const result = await ImageManipulator.manipulateAsync(
        sourceUri,
        [{ crop: { originX: ox, originY: oy, width: cw, height: ch } }],
        {
          compress: 0.92,
          format: png
            ? ImageManipulator.SaveFormat.PNG
            : ImageManipulator.SaveFormat.JPEG,
          base64: true,
        },
      );
      manipulatorUri = result.uri;
      if (!result.base64) {
        throw new Error('Échec du recadrage.');
      }
      const bytes = base64ToBytes(result.base64);
      // Re-seal must go through VaultImportDispatcher (caller: replaceItem strip ON).
      await onConfirm(bytes, png ? 'image/png' : 'image/jpeg');
    } catch (e) {
      onError(
        e instanceof Error ? e.message : 'Impossible d’appliquer le recadrage.',
      );
    } finally {
      if (manipulatorUri) {
        await secureWipePath(manipulatorUri).catch(() => {
          /* best-effort temp purge — do not leak path */
        });
      }
      onBusyChange(false);
    }
  }, [busy, mimeType, onBusyChange, onConfirm, onError, panX, panY, sourceUri, zoom]);

  useEffect(() => {
    editorRef.current = { zoomIn, zoomOut, reset, confirm };
    return () => {
      editorRef.current = null;
    };
  }, [confirm, editorRef, reset, zoomIn, zoomOut]);

  const resizeCropBy = useCallback(
    (corner: Corner, dx: number, dy: number, start: Rect) => {
      const b = boxRef.current;
      if (b.w <= 0) {
        return;
      }
      let { x, y, w, h } = start;
      if (corner === 'nw') {
        x += dx;
        y += dy;
        w -= dx;
        h -= dy;
      } else if (corner === 'ne') {
        y += dy;
        w += dx;
        h -= dy;
      } else if (corner === 'sw') {
        x += dx;
        w -= dx;
        h += dy;
      } else {
        w += dx;
        h += dy;
      }
      if (w < MIN_CROP_PX) {
        if (corner === 'nw' || corner === 'sw') {
          x = start.x + start.w - MIN_CROP_PX;
        }
        w = MIN_CROP_PX;
      }
      if (h < MIN_CROP_PX) {
        if (corner === 'nw' || corner === 'ne') {
          y = start.y + start.h - MIN_CROP_PX;
        }
        h = MIN_CROP_PX;
      }
      const next = clampCropToStage({ x, y, w, h }, b);
      setCrop(next);
      ensureImageCoversCrop(next);
    },
    [ensureImageCoversCrop],
  );

  const dragStartRef = useRef<Rect | null>(null);

  const makeCornerGesture = useCallback(
    (corner: Corner) =>
      Gesture.Pan()
        .onBegin(() => {
          dragStartRef.current = cropRef.current;
        })
        .onUpdate((e) => {
          const start = dragStartRef.current;
          if (!start) {
            return;
          }
          runOnJS(resizeCropBy)(
            corner,
            e.translationX,
            e.translationY,
            start,
          );
        }),
    [resizeCropBy],
  );

  const nwGesture = useMemo(() => makeCornerGesture('nw'), [makeCornerGesture]);
  const neGesture = useMemo(() => makeCornerGesture('ne'), [makeCornerGesture]);
  const swGesture = useMemo(() => makeCornerGesture('sw'), [makeCornerGesture]);
  const seGesture = useMemo(() => makeCornerGesture('se'), [makeCornerGesture]);

  const imagePanGesture = useMemo(
    () =>
      Gesture.Pan()
        .maxPointers(1)
        .onBegin(() => {
          savedPanX.value = panX.value;
          savedPanY.value = panY.value;
        })
        .onUpdate((e) => {
          const zMin = minZoomForCrop(
            boxW.value,
            boxH.value,
            natW.value,
            natH.value,
            cropWSv.value,
            cropHSv.value,
          );
          // Pan only when zoomed enough that the image can slide under the frame.
          if (zoom.value <= zMin + 0.001) {
            return;
          }
          const clamped = clampPanToCoverCrop(
            boxW.value,
            boxH.value,
            natW.value,
            natH.value,
            zoom.value,
            savedPanX.value + e.translationX,
            savedPanY.value + e.translationY,
            cropXSv.value,
            cropYSv.value,
            cropWSv.value,
            cropHSv.value,
          );
          panX.value = clamped.panX;
          panY.value = clamped.panY;
        }),
    [
      boxH,
      boxW,
      cropHSv,
      cropWSv,
      cropXSv,
      cropYSv,
      natH,
      natW,
      panX,
      panY,
      savedPanX,
      savedPanY,
      zoom,
    ],
  );

  const pinchGesture = useMemo(
    () =>
      Gesture.Pinch()
        .onBegin(() => {
          savedZoom.value = zoom.value;
          savedPanX.value = panX.value;
          savedPanY.value = panY.value;
        })
        .onUpdate((e) => {
          const zMin = minZoomForCrop(
            boxW.value,
            boxH.value,
            natW.value,
            natH.value,
            cropWSv.value,
            cropHSv.value,
          );
          const z0 = savedZoom.value;
          const z1 = clamp(z0 * e.scale, zMin, ZOOM_MAX);
          const old = imageRect(
            boxW.value,
            boxH.value,
            natW.value,
            natH.value,
            z0,
            savedPanX.value,
            savedPanY.value,
          );
          const fracX = old.w > 0 ? (e.focalX - old.x) / old.w : 0.5;
          const fracY = old.h > 0 ? (e.focalY - old.y) / old.h : 0.5;
          const neu = imageRect(
            boxW.value,
            boxH.value,
            natW.value,
            natH.value,
            z1,
            0,
            0,
          );
          const targetX = e.focalX - fracX * neu.w;
          const targetY = e.focalY - fracY * neu.h;
          const rawPanX = targetX - (boxW.value - neu.w) / 2;
          const rawPanY = targetY - (boxH.value - neu.h) / 2;
          const clamped = clampPanToCoverCrop(
            boxW.value,
            boxH.value,
            natW.value,
            natH.value,
            z1,
            rawPanX,
            rawPanY,
            cropXSv.value,
            cropYSv.value,
            cropWSv.value,
            cropHSv.value,
          );
          zoom.value = z1;
          panX.value = clamped.panX;
          panY.value = clamped.panY;
        }),
    [
      boxH,
      boxW,
      cropHSv,
      cropWSv,
      cropXSv,
      cropYSv,
      natH,
      natW,
      panX,
      panY,
      savedPanX,
      savedPanY,
      savedZoom,
      zoom,
    ],
  );

  const imageGesture = useMemo(
    () => Gesture.Simultaneous(imagePanGesture, pinchGesture),
    [imagePanGesture, pinchGesture],
  );

  const imageStyle = useAnimatedStyle(() => {
    const base = baseSize(boxW.value, boxH.value, natW.value, natH.value);
    const w = base.w * zoom.value;
    const h = base.h * zoom.value;
    return {
      position: 'absolute' as const,
      left: (boxW.value - w) / 2 + panX.value,
      top: (boxH.value - h) / 2 + panY.value,
      width: w,
      height: h,
    };
  });

  if (!visible || !sourceUri) {
    return null;
  }

  const corners: Array<{
    corner: Corner;
    gesture: ReturnType<typeof Gesture.Pan>;
    cx: number;
    cy: number;
  }> = crop
    ? [
        { corner: 'nw', gesture: nwGesture, cx: crop.x, cy: crop.y },
        { corner: 'ne', gesture: neGesture, cx: crop.x + crop.w, cy: crop.y },
        { corner: 'sw', gesture: swGesture, cx: crop.x, cy: crop.y + crop.h },
        {
          corner: 'se',
          gesture: seGesture,
          cx: crop.x + crop.w,
          cy: crop.y + crop.h,
        },
      ]
    : [];

  const ready = !!natural && box.w > 0 && box.h > 0;

  return (
    <View
      style={[
        styles.root,
        { paddingTop: topReserve, paddingBottom: bottomReserve },
      ]}
      pointerEvents="box-none"
    >
      <View style={styles.stage} onLayout={onLayout}>
        {ready ? (
          <GestureDetector gesture={imageGesture}>
            <Animated.View style={StyleSheet.absoluteFill}>
              <AnimatedImage
                source={{ uri: sourceUri }}
                style={imageStyle}
                resizeMode="stretch"
              />
            </Animated.View>
          </GestureDetector>
        ) : (
          <View style={styles.loading}>
            <ActivityIndicator color={colors.primary} />
          </View>
        )}

        {ready && crop ? (
          <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
            <View
              pointerEvents="none"
              style={[
                styles.dim,
                { left: 0, top: 0, right: 0, height: Math.max(0, crop.y) },
              ]}
            />
            <View
              pointerEvents="none"
              style={[
                styles.dim,
                {
                  left: 0,
                  top: crop.y + crop.h,
                  right: 0,
                  bottom: 0,
                },
              ]}
            />
            <View
              pointerEvents="none"
              style={[
                styles.dim,
                {
                  left: 0,
                  top: crop.y,
                  width: Math.max(0, crop.x),
                  height: crop.h,
                },
              ]}
            />
            <View
              pointerEvents="none"
              style={[
                styles.dim,
                {
                  left: crop.x + crop.w,
                  top: crop.y,
                  right: 0,
                  height: crop.h,
                },
              ]}
            />

            <View
              pointerEvents="none"
              style={[
                styles.cropFrame,
                {
                  left: crop.x,
                  top: crop.y,
                  width: crop.w,
                  height: crop.h,
                },
              ]}
            >
              <View style={styles.gridH} />
              <View style={[styles.gridH, { top: '66.66%' }]} />
              <View style={styles.gridV} />
              <View style={[styles.gridV, { left: '66.66%' }]} />
            </View>

            {corners.map(({ corner, gesture, cx, cy }) => (
              <GestureDetector key={corner} gesture={gesture}>
                <View
                  style={[
                    styles.handle,
                    {
                      left: cx - HANDLE / 2,
                      top: cy - HANDLE / 2,
                    },
                  ]}
                  accessibilityLabel={`Poignée ${corner}`}
                />
              </GestureDetector>
            ))}
          </View>
        ) : null}
      </View>

      <Text style={styles.hint} pointerEvents="none">
        Ratio libre · pincez / glissez l’image · poignées pour le cadre
      </Text>

      {busy ? (
        <View style={styles.busyOverlay} pointerEvents="none">
          <ActivityIndicator color={colors.primary} size="large" />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 8,
    backgroundColor: colors.background,
  },
  stage: {
    flex: 1,
    overflow: 'hidden',
  },
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dim: {
    position: 'absolute',
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
  },
  cropFrame: {
    position: 'absolute',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.92)',
    backgroundColor: 'transparent',
  },
  gridH: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: '33.33%',
    height: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(255, 255, 255, 0.35)',
  },
  gridV: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: '33.33%',
    width: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(255, 255, 255, 0.35)',
  },
  handle: {
    position: 'absolute',
    width: HANDLE,
    height: HANDLE,
    borderRadius: HANDLE / 2,
    backgroundColor: colors.text,
    borderWidth: 2,
    borderColor: colors.primary,
    zIndex: 4,
  },
  hint: {
    position: 'absolute',
    alignSelf: 'center',
    bottom: space.sm,
    left: space.md,
    right: space.md,
    textAlign: 'center',
    color: colors.textMuted,
    fontSize: 11,
    fontFamily: typography.fontFamily,
  },
  busyOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(7, 7, 9, 0.35)',
  },
});
