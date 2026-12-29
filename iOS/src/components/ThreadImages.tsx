import { Image } from "expo-image";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Alert, FlatList, Modal, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, { clamp, runOnJS, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { outpost, useOutpost } from "@/lib/client";
import type { GeneratedImage } from "@/lib/types";
import { galleryAspect } from "@/lib/transcript";
import { colors, fonts, radius, type } from "@/theme";
import { ArrowClockwise, X } from "./icons";
import { SidewaysScroll } from "./SidewaysScroll";

/** The thread whose replies are on screen, so an image can ask the Mac for its file. */
export const ThreadImageKey = createContext("");

/** `phase`, `aspect` and `error` come with generated images, which have no `src` until the Mac saves them. */
export type ThreadImageSource = { src: string; alt: string; phase?: GeneratedImage["phase"]; aspect?: number; error?: string };

type Loaded = { uri: string; width: number; height: number } | null;

function isWebImage(src: string) {
  return /^(https?:|data:)/i.test(src);
}

/**
 * Web images load directly; anything else is a file on the Mac, sent as a
 * phone-sized JPEG. A failed image reports why, tries again on `retry`, and
 * tries again by itself when the connection to the Mac comes back.
 */
function useImage(src: string) {
  const key = useContext(ThreadImageKey);
  const web = isWebImage(src);
  const { connection } = useOutpost();
  const [state, setState] = useState<{ src: string; loaded: Loaded; failed: boolean; error: string }>({ src: "", loaded: null, failed: false, error: "" });
  const [attempt, setAttempt] = useState(0);
  const retry = () => {
    setState({ src, loaded: null, failed: false, error: "" });
    setAttempt((current) => current + 1);
  };
  const failedHere = state.src === src && state.failed;
  const wasConnected = useRef(connection === "connected");
  useEffect(() => {
    const connected = connection === "connected";
    if (connected && !wasConnected.current && failedHere) retry();
    wasConnected.current = connected;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connection]);
  useEffect(() => {
    if (web) return undefined;
    if (!key) {
      setState({ src, loaded: null, failed: true, error: "" });
      return undefined;
    }
    let cancelled = false;
    outpost.threadImage(key, src)
      .then((image) => { if (!cancelled) setState({ src, loaded: { uri: image.dataUrl, width: image.width, height: image.height }, failed: false, error: "" }); })
      .catch((failure) => { if (!cancelled) setState({ src, loaded: null, failed: true, error: failure instanceof Error ? failure.message : "" }); });
    return () => { cancelled = true; };
  }, [key, src, web, attempt]);
  if (web) return { uri: src, loaded: state.src === src ? state.loaded : null, failed: failedHere, error: "", retry, setWebSize: (width: number, height: number) => setState({ src, loaded: { uri: src, width, height }, failed: false, error: "" }), setWebFailed: () => setState({ src, loaded: null, failed: true, error: "" }) };
  const current = state.src === src ? state : { loaded: null, failed: false, error: "" };
  return { uri: current.loaded?.uri || "", loaded: current.loaded, failed: current.failed, error: current.error, retry, setWebSize: () => {}, setWebFailed: () => {} };
}

/** An image that could not load: what it was, why, and a way to try again, so a failure never reads as a stray caption. */
function ImageFailed({ alt, error, onRetry }: { alt: string; error: string; onRetry: () => void }) {
  return (
    <Pressable onPress={onRetry} style={styles.failed} accessibilityRole="button" accessibilityLabel={`Try loading ${alt || "this image"} again`}>
      <ArrowClockwise size={18} color={colors.muted} />
      <View style={styles.failedBody}>
        {alt ? <Text style={styles.failedName} numberOfLines={2}>{alt}</Text> : null}
        <Text style={styles.failedDetail} numberOfLines={2}>{error || "This image did not load."}</Text>
        <Text style={styles.failedDetail}>Tap to try again.</Text>
      </View>
    </Pressable>
  );
}

function Placeholder({ style }: { style: object }) {
  const opacity = useSharedValue(0.5);
  useEffect(() => {
    opacity.value = withRepeat(withTiming(1, { duration: 800 }), -1, true);
  }, [opacity]);
  const pulse = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return <Animated.View style={[styles.placeholder, style, pulse]} accessibilityLabel="Loading image" />;
}

/** A generated image with no file: still being made, or it never arrived. */
function UnsavedImage({ source, style }: { source: ThreadImageSource; style: object }) {
  if (source.phase === "generating") {
    return (
      <View style={[styles.unsaved, style]}>
        <Placeholder style={[StyleSheet.absoluteFill, { borderRadius: 0 }]} />
        <Text style={styles.unsavedText}>Generating…</Text>
      </View>
    );
  }
  return (
    <View style={[styles.unsaved, style]}>
      <Text style={styles.failedName}>{source.phase === "failed" ? "Image failed" : "Image stopped"}</Text>
      {source.error ? <Text style={[styles.failedDetail, styles.unsavedDetail]} numberOfLines={3}>{source.error}</Text> : null}
    </View>
  );
}

const MAX_ZOOM = 5;
/** How far a swipe goes before it turns the page or closes the viewer. */
const SWIPE_DISTANCE = 70;
const SWIPE_VELOCITY = 600;
const DOUBLE_TAP_ZOOM = 2.5;

let reportedGestureError = false;

/** A gesture that fails says why once, instead of taking the whole app down. */
function reportGestureError(step: string, message: string) {
  if (reportedGestureError) return;
  reportedGestureError = true;
  Alert.alert("Zoom hit an error", `${step}: ${message}`);
}

/** Runs a gesture step on the UI thread and turns a thrown error into a report. */
function guarded<Event>(step: string, run: (event: Event) => void) {
  return (event: Event) => {
    "worklet";
    try {
      run(event);
    } catch (failure) {
      const message = failure && typeof failure === "object" && "message" in failure ? String((failure as { message: unknown }).message) : String(failure);
      runOnJS(reportGestureError)(step, message);
    }
  };
}

/**
 * A full-screen image that pinches to zoom around the fingers, pans while
 * zoomed, and double-taps to zoom in or back out. Panning stops at the image's
 * edges. At its normal size a sideways swipe calls `onStep`, and a swipe down
 * or a single tap closes the viewer.
 */
function ZoomableImage({ uri, alt, onStep, onClose }: { uri: string; alt: string; onStep: ((step: 1 | -1) => void) | null; onClose: () => void }) {
  const boxWidth = useSharedValue(0);
  const boxHeight = useSharedValue(0);
  const imageWidth = useSharedValue(0);
  const imageHeight = useSharedValue(0);
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const savedX = useSharedValue(0);
  const savedY = useSharedValue(0);
  const focusX = useSharedValue(0);
  const focusY = useSharedValue(0);
  /** 1 while a swipe moves the unzoomed image sideways, 2 while it moves it down, 0 otherwise. */
  const swipeAxis = useSharedValue(0);
  const canStep = Boolean(onStep);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const stepRef = useRef(onStep);
  stepRef.current = onStep;

  const gestures = useMemo(() => {
    const step = (direction: 1 | -1) => stepRef.current?.(direction);
    const close = () => closeRef.current();
    /** How far the image may move from center at a zoom level before an edge comes into view. */
    const limitX = (zoom: number) => {
      "worklet";
      const fit = imageWidth.value > 0 && imageHeight.value > 0 ? Math.min(boxWidth.value / imageWidth.value, boxHeight.value / imageHeight.value) : 1;
      const shown = imageWidth.value > 0 ? imageWidth.value * fit : boxWidth.value;
      return Math.max(0, (shown * zoom - boxWidth.value) / 2);
    };
    const limitY = (zoom: number) => {
      "worklet";
      const fit = imageWidth.value > 0 && imageHeight.value > 0 ? Math.min(boxWidth.value / imageWidth.value, boxHeight.value / imageHeight.value) : 1;
      const shown = imageHeight.value > 0 ? imageHeight.value * fit : boxHeight.value;
      return Math.max(0, (shown * zoom - boxHeight.value) / 2);
    };
    const settle = () => {
      "worklet";
      const zoomed = scale.value > 1;
      const nextScale = zoomed ? scale.value : 1;
      const nextX = zoomed ? clamp(x.value, -limitX(nextScale), limitX(nextScale)) : 0;
      const nextY = zoomed ? clamp(y.value, -limitY(nextScale), limitY(nextScale)) : 0;
      if (!zoomed) scale.value = withTiming(1, { duration: 180 });
      x.value = withTiming(nextX, { duration: 180 });
      y.value = withTiming(nextY, { duration: 180 });
      savedScale.value = nextScale;
      savedX.value = nextX;
      savedY.value = nextY;
    };

    const pinch = Gesture.Pinch()
      .onStart(guarded("pinch start", (event: { focalX: number; focalY: number }) => {
        "worklet";
        savedScale.value = scale.value;
        savedX.value = x.value;
        savedY.value = y.value;
        focusX.value = event.focalX - boxWidth.value / 2;
        focusY.value = event.focalY - boxHeight.value / 2;
      }))
      .onUpdate(guarded("pinch", (event: { scale: number }) => {
        "worklet";
        const base = savedScale.value > 0 ? savedScale.value : 1;
        const next = clamp(base * event.scale, 0.7, MAX_ZOOM);
        const ratio = next / base;
        scale.value = next;
        x.value = focusX.value - (focusX.value - savedX.value) * ratio;
        y.value = focusY.value - (focusY.value - savedY.value) * ratio;
      }))
      .onEnd(guarded("pinch end", () => {
        "worklet";
        settle();
      }));

    const pan = Gesture.Pan()
      .averageTouches(true)
      .onStart(guarded("pan start", () => {
        "worklet";
        savedX.value = x.value;
        savedY.value = y.value;
        swipeAxis.value = 0;
      }))
      .onUpdate(guarded("pan", (event: { translationX: number; translationY: number; numberOfPointers: number }) => {
        "worklet";
        if (scale.value <= 1) {
          if (event.numberOfPointers !== 1) {
            swipeAxis.value = 0;
            return;
          }
          // The first events can report no movement yet, which says nothing about the direction.
          if (!swipeAxis.value && Math.max(Math.abs(event.translationX), Math.abs(event.translationY)) > 4) swipeAxis.value = Math.abs(event.translationX) > Math.abs(event.translationY) ? 1 : 2;
          x.value = swipeAxis.value === 1 ? (canStep ? event.translationX : event.translationX / 4) : 0;
          y.value = swipeAxis.value === 2 ? Math.max(0, event.translationY) : 0;
          return;
        }
        swipeAxis.value = 0;
        const maxX = limitX(scale.value);
        const maxY = limitY(scale.value);
        const nextX = savedX.value + event.translationX;
        const nextY = savedY.value + event.translationY;
        x.value = nextX > maxX ? maxX + (nextX - maxX) / 3 : nextX < -maxX ? -maxX + (nextX + maxX) / 3 : nextX;
        y.value = nextY > maxY ? maxY + (nextY - maxY) / 3 : nextY < -maxY ? -maxY + (nextY + maxY) / 3 : nextY;
      }))
      .onEnd(guarded("pan end", (event: { translationX: number; translationY: number; velocityX: number; velocityY: number }) => {
        "worklet";
        const axis = swipeAxis.value;
        swipeAxis.value = 0;
        if (axis === 1 && canStep && (Math.abs(event.translationX) > SWIPE_DISTANCE || Math.abs(event.velocityX) > SWIPE_VELOCITY)) runOnJS(step)(event.translationX < 0 ? 1 : -1);
        if (axis === 2 && event.translationY > 0 && (event.translationY > SWIPE_DISTANCE * 1.5 || event.velocityY > SWIPE_VELOCITY)) {
          runOnJS(close)();
          return;
        }
        settle();
      }));

    const doubleTap = Gesture.Tap()
      .numberOfTaps(2)
      .onEnd(guarded("double tap", (event: { x: number; y: number }) => {
        "worklet";
        const zoomIn = scale.value <= 1.05;
        const nextScale = zoomIn ? DOUBLE_TAP_ZOOM : 1;
        const nextX = zoomIn ? clamp((event.x - boxWidth.value / 2) * (1 - DOUBLE_TAP_ZOOM), -limitX(DOUBLE_TAP_ZOOM), limitX(DOUBLE_TAP_ZOOM)) : 0;
        const nextY = zoomIn ? clamp((event.y - boxHeight.value / 2) * (1 - DOUBLE_TAP_ZOOM), -limitY(DOUBLE_TAP_ZOOM), limitY(DOUBLE_TAP_ZOOM)) : 0;
        scale.value = withTiming(nextScale, { duration: 220 });
        x.value = withTiming(nextX, { duration: 220 });
        y.value = withTiming(nextY, { duration: 220 });
        savedScale.value = nextScale;
        savedX.value = nextX;
        savedY.value = nextY;
      }));

    const singleTap = Gesture.Tap()
      .runOnJS(true)
      .onEnd(() => {
        if (savedScale.value <= 1) closeRef.current();
      });

    return Gesture.Simultaneous(pinch, pan, Gesture.Exclusive(doubleTap, singleTap));
  }, [boxWidth, boxHeight, imageWidth, imageHeight, scale, savedScale, x, y, savedX, savedY, focusX, focusY, swipeAxis, canStep]);

  const transform = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }, { translateY: y.value }, { scale: scale.value }] }));

  return (
    <GestureDetector gesture={gestures}>
      <View
        style={styles.viewerStage}
        collapsable={false}
        onLayout={(event: LayoutChangeEvent) => {
          boxWidth.value = event.nativeEvent.layout.width;
          boxHeight.value = event.nativeEvent.layout.height;
        }}
        accessibilityHint="Pinch or double-tap to zoom. Swipe down or tap to close."
      >
        <Animated.View style={[styles.viewerImage, transform]}>
          <Image
            source={{ uri }}
            style={styles.viewerImage}
            contentFit="contain"
            accessibilityLabel={alt || "Image"}
            onLoad={(event) => {
              imageWidth.value = event.source.width;
              imageHeight.value = event.source.height;
            }}
          />
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

function ViewerImage({ source, onStep, onClose }: { source: ThreadImageSource; onStep: ((step: 1 | -1) => void) | null; onClose: () => void }) {
  const image = useImage(source.src);
  if (image.failed) return <View style={styles.viewerMessage}><ImageFailed alt={source.alt} error={image.error} onRetry={image.retry} /></View>;
  if (!image.uri) return <View style={styles.viewerMessage}><ActivityIndicator color={colors.muted} /></View>;
  return <ZoomableImage uri={image.uri} alt={source.alt} onStep={onStep} onClose={onClose} />;
}

/** Full screen, over one image or a set to swipe through. */
function Viewer({ images, index, onIndex, onClose }: { images: ThreadImageSource[]; index: number; onIndex: (index: number) => void; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const source = images[index];
  if (!source) return null;
  const step = images.length > 1 ? (direction: 1 | -1) => onIndex(Math.min(images.length - 1, Math.max(0, index + direction))) : null;
  return (
    <Modal visible animationType="fade" presentationStyle="overFullScreen" transparent onRequestClose={onClose} statusBarTranslucent>
      <GestureHandlerRootView style={styles.viewer}>
        <ViewerImage key={`${index}:${source.src}`} source={source} onStep={step} onClose={onClose} />
        {images.length > 1 ? <View style={[styles.counter, { bottom: insets.bottom + 16 }]} pointerEvents="none"><Text style={styles.counterText}>{index + 1} / {images.length}</Text></View> : null}
        <Pressable onPress={onClose} hitSlop={10} style={[styles.viewerClose, { top: insets.top + 8 }]} accessibilityRole="button" accessibilityLabel="Close image">
          <X size={20} color={colors.ink} />
        </Pressable>
      </GestureHandlerRootView>
    </Modal>
  );
}

const OpenThreadImage = createContext<(src: string, alt: string) => void>(() => {});

/** Opens an image from a link in a reply, such as "[Side comparison](/renders/side.png)". */
export function useOpenThreadImage() {
  return useContext(OpenThreadImage);
}

/**
 * Hosts the full-screen viewer for image links in a thread's replies. Links sit
 * inside text, which cannot hold a modal, so they ask this host to open one.
 */
export function ThreadImageViewer({ threadKey, children }: { threadKey: string; children: ReactNode }) {
  const [viewing, setViewing] = useState<ThreadImageSource | null>(null);
  const open = (src: string, alt: string) => {
    const load: Promise<unknown> = isWebImage(src) ? Promise.resolve() : outpost.threadImage(threadKey, src);
    load.then(() => setViewing({ src, alt })).catch((failure) => {
      Alert.alert("Could not open that image", failure instanceof Error ? failure.message : "Your Mac did not send it.");
    });
  };
  return (
    <OpenThreadImage.Provider value={open}>
      {children}
      {viewing ? <ThreadImageKey.Provider value={threadKey}><Viewer images={[viewing]} index={0} onIndex={() => {}} onClose={() => setViewing(null)} /></ThreadImageKey.Provider> : null}
    </OpenThreadImage.Provider>
  );
}

/** Images in a row: one on its own, or a gallery to swipe through. */
export function ThreadImages({ images }: { images: ThreadImageSource[] }) {
  if (images.length > 1) return <ImageGallery images={images} />;
  return images[0] ? <ThreadImage source={images[0]} /> : null;
}

/** One image, at its own shape up to a tall cap. Tap opens it full screen. */
function ThreadImage({ source }: { source: ThreadImageSource }) {
  if (!source.src) return <UnsavedImage source={source} style={{ width: "100%", borderRadius: radius.md, aspectRatio: Math.max(0.8, source.aspect || 4 / 3) }} />;
  return <SavedImage source={source} />;
}

function SavedImage({ source }: { source: ThreadImageSource }) {
  const { src, alt } = source;
  const image = useImage(src);
  const [width, setWidth] = useState(0);
  const [open, setOpen] = useState(false);
  if (image.failed) return <ImageFailed alt={alt} error={image.error} onRetry={image.retry} />;
  const aspect = image.loaded ? image.loaded.width / Math.max(1, image.loaded.height) : source.aspect || 4 / 3;
  const height = width ? Math.min(width / aspect, width * 1.25) : 0;
  return (
    <View onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)}>
      {image.uri ? (
        <Pressable onPress={() => setOpen(true)} accessibilityRole="imagebutton" accessibilityLabel={alt ? `View ${alt} full size` : "View image full size"}>
          <Image
            source={{ uri: image.uri }}
            style={[styles.image, { height: height || 220 }]}
            contentFit="contain"
            transition={150}
            onLoad={(event) => image.setWebSize(event.source.width, event.source.height)}
            onError={image.setWebFailed}
          />
        </Pressable>
      ) : (
        <Placeholder style={{ height: height || 220 }} />
      )}
      {open && image.uri ? <Viewer images={[source]} index={0} onIndex={() => {}} onClose={() => setOpen(false)} /> : null}
    </View>
  );
}

function SavedSlide({ source, size, onOpen }: { source: ThreadImageSource; size: { width: number; height: number }; onOpen: () => void }) {
  const image = useImage(source.src);
  if (image.failed) return <ImageFailed alt={source.alt} error={image.error} onRetry={image.retry} />;
  if (!image.uri) return <Placeholder style={[size, { borderRadius: 0 }]} />;
  return (
    <Pressable onPress={onOpen} style={size} accessibilityRole="imagebutton" accessibilityLabel={source.alt ? `View ${source.alt} full size` : "View image full size"}>
      <Image source={{ uri: image.uri }} style={size} contentFit="contain" transition={150} onError={image.setWebFailed} />
    </Pressable>
  );
}

function Thumb({ source, onOpen }: { source: ThreadImageSource; onOpen: () => void }) {
  const image = useImage(source.src);
  if (image.failed) return <Pressable onPress={image.retry} style={[styles.thumb, styles.thumbMissing]} accessibilityRole="button" accessibilityLabel={`Try loading ${source.alt || "this image"} again`}><ArrowClockwise size={16} color={colors.muted} /><Text style={styles.thumbName} numberOfLines={2}>{source.alt}</Text></Pressable>;
  if (!image.uri) return <Placeholder style={styles.thumb} />;
  return (
    <Pressable onPress={onOpen} accessibilityRole="imagebutton" accessibilityLabel={source.alt ? `View ${source.alt}` : "View image"}>
      <Image source={{ uri: image.uri }} style={styles.thumb} contentFit="cover" transition={150} onError={image.setWebFailed} />
    </Pressable>
  );
}

/** Small thumbnails for images the agent looked at, as the desktop's "Viewed 2 images". Tap opens them full screen. */
export function ImageThumbs({ images }: { images: ThreadImageSource[] }) {
  const [viewing, setViewing] = useState(-1);
  return (
    <View style={styles.thumbs}>
      {images.map((source, index) => <Thumb key={`${index}:${source.src}`} source={source} onOpen={() => setViewing(index)} />)}
      {viewing >= 0 ? <Viewer images={images} index={viewing} onIndex={setViewing} onClose={() => setViewing(-1)} /> : null}
    </View>
  );
}

/**
 * Two or more images in a row, as the desktop's gallery: one stage that swipes
 * between them, with a "1 / 3" counter. Tap opens the set full screen, and the
 * stage follows to the image it was closed on.
 */
function ImageGallery({ images }: { images: ThreadImageSource[] }) {
  const [width, setWidth] = useState(0);
  const [index, setIndex] = useState(0);
  const [viewing, setViewing] = useState(false);
  const stage = useRef<FlatList<ThreadImageSource>>(null);
  const size = { width, height: Math.round(width / galleryAspect(images)) };
  // Only saved images open full screen, so the viewer's positions differ from the stage's.
  const saved = images.flatMap((image, position) => (image.src ? [position] : []));
  const show = (position: number) => {
    setIndex(position);
    stage.current?.scrollToOffset({ offset: position * width, animated: false });
  };
  return (
    <View style={styles.gallery} onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)}>
      {width > 0 && (
        <SidewaysScroll>
          <FlatList
            ref={stage}
            data={images}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            keyExtractor={(_, position) => String(position)}
            renderItem={({ item, index: position }) => (
              <View style={[size, styles.slide]}>
                {item.src ? <SavedSlide source={item} size={size} onOpen={() => { show(position); setViewing(true); }} /> : <UnsavedImage source={item} style={size} />}
              </View>
            )}
            onMomentumScrollEnd={(event) => setIndex(Math.round(event.nativeEvent.contentOffset.x / Math.max(1, width)))}
            getItemLayout={(_, position) => ({ length: width, offset: width * position, index: position })}
          />
        </SidewaysScroll>
      )}
      <View style={[styles.counter, styles.galleryCounter]} pointerEvents="none">
        <Text style={styles.counterText}>{Math.min(index + 1, images.length)} / {images.length}</Text>
      </View>
      {viewing ? <Viewer images={saved.map((position) => images[position])} index={Math.max(0, saved.indexOf(index))} onIndex={(next) => show(saved[next])} onClose={() => setViewing(false)} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  image: { width: "100%", borderRadius: radius.md, backgroundColor: colors.surface1 },
  placeholder: { width: "100%", borderRadius: radius.md, backgroundColor: colors.surface1 },
  failed: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: radius.md, backgroundColor: colors.surface1 },
  failedBody: { flex: 1, gap: 2 },
  failedName: { color: colors.inkSoft, fontFamily: fonts.medium, fontSize: type.body },
  failedDetail: { color: colors.muted, fontFamily: fonts.regular, fontSize: type.caption },
  gallery: { borderRadius: radius.md, overflow: "hidden", backgroundColor: colors.surface1 },
  thumbs: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  thumb: { width: 132, height: 94, borderRadius: radius.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, backgroundColor: colors.surface1, overflow: "hidden" },
  thumbMissing: { alignItems: "center", justifyContent: "center", gap: 4, padding: 8 },
  thumbName: { color: colors.quiet, fontFamily: fonts.regular, fontSize: type.caption, textAlign: "center" },
  slide: { alignItems: "center", justifyContent: "center" },
  unsaved: { alignItems: "center", justifyContent: "center", gap: 4, padding: 20, overflow: "hidden", backgroundColor: colors.surface1 },
  unsavedText: { color: colors.muted, fontFamily: fonts.medium, fontSize: type.body },
  unsavedDetail: { textAlign: "center" },
  galleryCounter: { bottom: 12 },
  counter: { position: "absolute", alignSelf: "center", paddingHorizontal: 12, paddingVertical: 5, borderRadius: radius.pill, backgroundColor: "rgba(12, 12, 12, 0.72)" },
  counterText: { color: colors.ink, fontFamily: fonts.medium, fontSize: type.caption + 1 },
  viewer: { flex: 1, backgroundColor: "#000000" },
  viewerStage: { flex: 1, overflow: "hidden" },
  viewerMessage: { flex: 1, justifyContent: "center", paddingHorizontal: 24 },
  viewerImage: { width: "100%", height: "100%" },
  viewerClose: { position: "absolute", right: 16, width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: colors.popup },
});
