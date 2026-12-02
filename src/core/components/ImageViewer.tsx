import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BackHandler,
  type ImageLoadEvent,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { Icon } from './Icon';
import { Portal } from './Overlay';
import { AppText } from './Text';

type ImageViewerProps = {
  images: string[];
  initialIndex?: number;
  visible: boolean;
  onClose: () => void;
  /** When set, a share button shares the image currently on screen (by index). */
  onShare?: (index: number) => void;
};

type Size = { w: number; h: number };

const MAX_SCALE = 5;
const DOUBLE_TAP_SCALE = 2.5;
const SETTLE = { duration: 200 };
/** A swipe past this fraction of the screen, or faster than this, turns the page. */
const PAGE_TURN_DISTANCE = 0.25;
const PAGE_TURN_VELOCITY = 500;

/** The on-screen size of an image drawn with resizeMode="contain". */
function fittedSize(natural: Size | undefined, width: number, height: number): Size {
  'worklet';
  if (!natural || natural.w <= 0 || natural.h <= 0) return { w: width, h: height };
  const fit = Math.min(width / natural.w, height / natural.h);
  return { w: natural.w * fit, h: natural.h * fit };
}

/** Keeps a zoomed image's edge from being dragged inside the screen edge. */
function clampOffset(offset: number, content: number, viewport: number): number {
  'worklet';
  const max = Math.max(0, (content - viewport) / 2);
  return Math.min(max, Math.max(-max, offset));
}

/**
 * Full-screen image viewer over a black scrim (no RN Modal): swipe between
 * images, pinch or double-tap to zoom, drag to look around a zoomed image.
 *
 * The viewer is mounted only while open. AttachmentStrip renders it as soon as a
 * note has an attachment, which first happens on returning from the camera or
 * gallery; mounting the viewer's Reanimated values and animated styles in that
 * same render froze the editor's keyboard-driven styles and left a gap under its
 * toolbars. Closed, it renders nothing and sets nothing up.
 */
export function ImageViewer({ visible, ...props }: ImageViewerProps) {
  if (!visible) return null;
  return <OpenViewer {...props} />;
}

/**
 * Paging is a gesture-handler pan rather than a horizontal ScrollView, because
 * on Android a native ScrollView claims the touch as soon as two fingers spread
 * sideways and cancels the pinch.
 */
function OpenViewer({
  images,
  initialIndex = 0,
  onClose,
  onShare,
}: Omit<ImageViewerProps, 'visible'>) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [index, setIndex] = useState(initialIndex);
  const count = images.length;

  const current = useSharedValue(initialIndex);
  const dragX = useSharedValue(0);
  const scale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const pinching = useSharedValue(false);
  const start = useSharedValue({ scale: 1, tx: 0, ty: 0, focalX: 0, focalY: 0 });
  const sizes = useSharedValue<Record<string, Size>>({});

  // A rotation changes the fitted size, so start the new layout unzoomed.
  useEffect(() => {
    scale.value = 1;
    tx.value = 0;
    ty.value = 0;
  }, [width, height, scale, tx, ty]);

  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => back.remove();
  }, [onClose]);

  const onImageSize = useCallback(
    (uri: string, natural: Size) => {
      sizes.value = { ...sizes.value, [uri]: natural };
    },
    [sizes],
  );

  const gesture = useMemo(() => {
    const centreX = width / 2;
    const centreY = height / 2;

    const currentFit = () => {
      'worklet';
      return fittedSize(sizes.value[images[current.value]], width, height);
    };

    const settle = () => {
      'worklet';
      if (scale.value <= 1) {
        scale.value = withTiming(1, SETTLE);
        tx.value = withTiming(0, SETTLE);
        ty.value = withTiming(0, SETTLE);
        return;
      }
      const target = Math.min(MAX_SCALE, scale.value);
      const ratio = target / scale.value;
      const fit = currentFit();
      scale.value = withTiming(target, SETTLE);
      tx.value = withTiming(clampOffset(tx.value * ratio, fit.w * target, width), SETTLE);
      ty.value = withTiming(clampOffset(ty.value * ratio, fit.h * target, height), SETTLE);
    };

    const pinch = Gesture.Pinch()
      .onStart((e) => {
        pinching.value = true;
        dragX.value = withTiming(0, SETTLE);
        start.value = {
          scale: scale.value,
          tx: tx.value,
          ty: ty.value,
          focalX: e.focalX - centreX,
          focalY: e.focalY - centreY,
        };
      })
      .onUpdate((e) => {
        const s0 = start.value;
        const next = Math.min(MAX_SCALE * 1.5, Math.max(0.5, s0.scale * e.scale));
        const ratio = next / s0.scale;
        // Keep the point that was under the fingers at the start under them now.
        tx.value = e.focalX - centreX - ratio * (s0.focalX - s0.tx);
        ty.value = e.focalY - centreY - ratio * (s0.focalY - s0.ty);
        scale.value = next;
      })
      .onFinalize(() => {
        // A one-finger touch begins the pinch and then fails it; only settle a real pinch.
        if (!pinching.value) return;
        pinching.value = false;
        settle();
      });

    const pan = Gesture.Pan()
      .minDistance(10)
      .onChange((e) => {
        if (pinching.value) return;
        if (scale.value > 1.01) {
          const fit = currentFit();
          tx.value = clampOffset(tx.value + e.changeX, fit.w * scale.value, width);
          ty.value = clampOffset(ty.value + e.changeY, fit.h * scale.value, height);
          return;
        }
        const next = dragX.value + e.changeX;
        const pastEnd = (current.value === 0 && next > 0) || (current.value === count - 1 && next < 0);
        dragX.value = pastEnd ? dragX.value + e.changeX / 3 : next;
      })
      .onFinalize((e) => {
        if (dragX.value === 0) return;
        let page = current.value;
        const distance = width * PAGE_TURN_DISTANCE;
        if (dragX.value < 0 && (dragX.value < -distance || e.velocityX < -PAGE_TURN_VELOCITY)) {
          page = Math.min(count - 1, page + 1);
        } else if (dragX.value > 0 && (dragX.value > distance || e.velocityX > PAGE_TURN_VELOCITY)) {
          page = Math.max(0, page - 1);
        }
        if (page !== current.value) {
          // Shift the drag by a page so the strip doesn't jump, then slide home.
          dragX.value += (page - current.value) * width;
          current.value = page;
          scheduleOnRN(setIndex, page);
        }
        dragX.value = withTiming(0, SETTLE);
      });

    const doubleTap = Gesture.Tap()
      .numberOfTaps(2)
      .onEnd((e) => {
        if (scale.value > 1.01) {
          scale.value = withTiming(1, SETTLE);
          tx.value = withTiming(0, SETTLE);
          ty.value = withTiming(0, SETTLE);
          return;
        }
        const fit = currentFit();
        const offsetX = (e.x - centreX) * (1 - DOUBLE_TAP_SCALE);
        const offsetY = (e.y - centreY) * (1 - DOUBLE_TAP_SCALE);
        scale.value = withTiming(DOUBLE_TAP_SCALE, SETTLE);
        tx.value = withTiming(clampOffset(offsetX, fit.w * DOUBLE_TAP_SCALE, width), SETTLE);
        ty.value = withTiming(clampOffset(offsetY, fit.h * DOUBLE_TAP_SCALE, height), SETTLE);
      });

    return Gesture.Race(doubleTap, Gesture.Simultaneous(pinch, pan));
  }, [width, height, count, images, current, dragX, scale, tx, ty, pinching, start, sizes]);

  const stripStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: -current.value * width + dragX.value }],
  }));

  return (
    <Portal>
      <View style={styles.backdrop}>
        <GestureDetector gesture={gesture}>
          <View style={styles.viewport}>
            <Animated.View style={[styles.strip, { width: width * count }, stripStyle]}>
              {images.map((uri, page) => (
                <ViewerPage
                  key={uri}
                  uri={uri}
                  page={page}
                  width={width}
                  height={height}
                  current={current}
                  scale={scale}
                  tx={tx}
                  ty={ty}
                  onSize={onImageSize}
                />
              ))}
            </Animated.View>
          </View>
        </GestureDetector>

        <Pressable
          onPress={onClose}
          hitSlop={12}
          style={[styles.chip, styles.close, { top: insets.top + 8 }]}
          accessibilityLabel="Close image"
        >
          <Icon name="x" size={24} color="onScrim" />
        </Pressable>

        {onShare ? (
          // Top-left, away from the close button, so a mis-tap never shares.
          <Pressable
            onPress={() => onShare(index)}
            hitSlop={12}
            style={[styles.chip, styles.share, { top: insets.top + 8 }]}
            accessibilityLabel="Share image"
          >
            <Icon name="share-2" size={20} color="onScrim" />
          </Pressable>
        ) : null}

        {count > 1 ? (
          <View style={[styles.counter, { bottom: insets.bottom + 20 }]}>
            <AppText variant="labelMd" color="onScrim">
              {index + 1} / {count}
            </AppText>
          </View>
        ) : null}
      </View>
    </Portal>
  );
}

type ViewerPageProps = {
  uri: string;
  page: number;
  width: number;
  height: number;
  current: SharedValue<number>;
  scale: SharedValue<number>;
  tx: SharedValue<number>;
  ty: SharedValue<number>;
  onSize: (uri: string, natural: Size) => void;
};

/** One image in the strip; only the current page takes the zoom transform. */
function ViewerPage({ uri, page, width, height, current, scale, tx, ty, onSize }: ViewerPageProps) {
  const zoomStyle = useAnimatedStyle(() => {
    const active = current.value === page;
    return {
      transform: [
        { translateX: active ? tx.value : 0 },
        { translateY: active ? ty.value : 0 },
        { scale: active ? scale.value : 1 },
      ],
    };
  });

  const onLoad = (e: ImageLoadEvent) => {
    const { width: w, height: h } = e.nativeEvent.source;
    onSize(uri, { w, h });
  };

  return (
    <View style={{ width, height }}>
      <Animated.Image
        source={{ uri }}
        style={[styles.image, zoomStyle]}
        resizeMode="contain"
        onLoad={onLoad}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: '#000000' },
  viewport: { flex: 1, overflow: 'hidden' },
  strip: { flex: 1, flexDirection: 'row' },
  image: { width: '100%', height: '100%' },
  close: { right: 16 },
  share: { left: 16 },
  chip: {
    position: 'absolute',
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.4)',
  },
  counter: {
    position: 'absolute',
    alignSelf: 'center',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
});
