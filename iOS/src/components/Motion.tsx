import MaskedView from "@react-native-masked-view/masked-view";
import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View, type PressableProps, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import Animated, {
  Easing,
  Keyframe,
  interpolateColor,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { colors, motion } from "@/theme";

/** The desktop's --ease-smooth-out, the curve Outpost uses for opens, closes, and presses. */
export const SMOOTH_OUT = Easing.bezier(0.22, 1, 0.36, 1);

/** A quiet entrance: fade with a slight settle over the desktop's 250ms fast duration. No overshoot. */
export const enterSoft = new Keyframe({
  0: { opacity: 0, transform: [{ scale: 0.98 }] },
  100: { opacity: 1, transform: [{ scale: 1 }], easing: SMOOTH_OUT },
}).duration(250);

// The desktop's `t-matrix` loader, orbit variant: eight ring dots light in turn around a steady centre.
const MATRIX_ORBIT_RING = [1, 2, 7, 11, 14, 13, 8, 4];

function MatrixDot({ progress, delay, size, base, active }: { progress: SharedValue<number>; delay: number | null; size: number; base: string; active: string }) {
  const style = useAnimatedStyle(() => {
    if (delay === null) return { backgroundColor: base };
    const phase = (progress.value - delay + 1) % 1;
    const level = phase < 0.15 ? phase / 0.15 : phase < 0.45 ? 1 - (phase - 0.15) / 0.3 : 0;
    return { backgroundColor: interpolateColor(level, [0, 1], [base, active]) };
  });
  return <Animated.View style={[{ width: size, height: size, borderRadius: size * 0.25 }, style]} />;
}

export function MatrixLoader({ dot = 3, gap = 2, base = colors.matrixBase, active = colors.matrixActive }: { dot?: number; gap?: number; base?: string; active?: string }) {
  const reduced = useReducedMotion();
  const progress = useSharedValue(0);
  useEffect(() => {
    if (reduced) return;
    progress.value = withRepeat(withTiming(1, { duration: motion.matrixCycle, easing: Easing.linear, reduceMotion: ReduceMotion.System }), -1, false);
  }, [progress, reduced]);
  return (
    <View style={{ width: dot * 4 + gap * 3, flexDirection: "row", flexWrap: "wrap", gap }} accessibilityLabel="Working">
      {Array.from({ length: 16 }, (_, index) => {
        const ring = MATRIX_ORBIT_RING.indexOf(index);
        return <MatrixDot key={index} progress={progress} delay={ring === -1 ? null : ring / 8} size={dot} base={base} active={active} />;
      })}
    </View>
  );
}

const SHIMMER_MS = 2000;
// desktop/src/styles.css status-shimmer: a 220%-wide muted, ink, muted band whose
// background-position runs 200% to -200%, so its left edge travels -2.4 to 2.4 widths.
const SHIMMER_BAND = 2.2;
const SHIMMER_TRAVEL = 2.4;

/**
 * Live work status, with the desktop's shimmer: a brighter band sweeps across
 * the text every two seconds. The text masks a muted fill with the moving
 * band on top. Reduced motion shows plain muted text.
 */
export function Shimmer({ children, style, numberOfLines }: { children: ReactNode; style?: StyleProp<TextStyle>; numberOfLines?: number }) {
  const reduced = useReducedMotion();
  const [width, setWidth] = useState(0);
  const progress = useSharedValue(0);
  const base = String(StyleSheet.flatten(style)?.color || colors.muted);
  useEffect(() => {
    if (reduced) return;
    progress.value = 0;
    progress.value = withRepeat(withTiming(1, { duration: SHIMMER_MS, easing: Easing.linear }), -1, false);
  }, [progress, reduced]);
  const sweep = useAnimatedStyle(() => ({ transform: [{ translateX: width * (-SHIMMER_TRAVEL + progress.value * SHIMMER_TRAVEL * 2) }] }));
  if (reduced) return <Text style={style} numberOfLines={numberOfLines}>{children}</Text>;
  return (
    <MaskedView style={styles.shimmer} maskElement={<Text style={style} numberOfLines={numberOfLines}>{children}</Text>}>
      {/* The invisible copy sizes the mask; the fills show only through the text. */}
      <Text style={[style, styles.shimmerSizer]} numberOfLines={numberOfLines} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>{children}</Text>
      <View style={[styles.shimmerFill, { backgroundColor: base }]} />
      {width > 0 ? (
        <Animated.View style={[styles.shimmerBand, { width: width * SHIMMER_BAND }, sweep]}>
          <Svg width="100%" height="100%">
            <Defs>
              <LinearGradient id="status-shimmer" x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0.18" stopColor={base} />
                <Stop offset="0.48" stopColor={colors.ink} />
                <Stop offset="0.78" stopColor={base} />
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill="url(#status-shimmer)" />
          </Svg>
        </Animated.View>
      ) : null}
    </MaskedView>
  );
}

/**
 * The status icon beside a shimmering line, as the desktop's caret shimmer:
 * its color eases from muted to ink and back on the same two-second clock.
 */
export function ShimmerIcon({ icon: IconComponent, size = 16 }: { icon: ComponentType<{ size?: number; color?: string }>; size?: number }) {
  const reduced = useReducedMotion();
  const glow = useSharedValue(0);
  useEffect(() => {
    if (reduced) return;
    glow.value = 0;
    glow.value = withRepeat(withTiming(1, { duration: SHIMMER_MS / 2, easing: Easing.linear }), -1, true);
  }, [glow, reduced]);
  const ink = useAnimatedStyle(() => ({ opacity: glow.value }));
  return (
    <View>
      <IconComponent size={size} color={colors.muted} />
      {reduced ? null : <Animated.View style={[styles.shimmerFill, ink]}><IconComponent size={size} color={colors.ink} /></Animated.View>}
    </View>
  );
}

/** A pressable that dips slightly while held. */
export function PressScale({ children, style, scaleTo = 0.97, ...props }: PressableProps & { style?: StyleProp<ViewStyle>; scaleTo?: number; children: ReactNode }) {
  const scale = useSharedValue(1);
  const animated = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return (
    <Pressable
      {...props}
      onPressIn={(event) => {
        scale.value = withTiming(scaleTo, { duration: 120, easing: SMOOTH_OUT });
        props.onPressIn?.(event);
      }}
      onPressOut={(event) => {
        scale.value = withTiming(1, { duration: 180, easing: SMOOTH_OUT });
        props.onPressOut?.(event);
      }}
    >
      <Animated.View style={[style, animated]}>{children}</Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  shimmer: { flexShrink: 1 },
  shimmerSizer: { opacity: 0 },
  shimmerFill: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
  shimmerBand: { position: "absolute", top: 0, bottom: 0, left: 0 },
});
