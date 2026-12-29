import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { cancelAnimation, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withRepeat, withSequence, withTiming } from "react-native-reanimated";
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from "react-native-svg";
import { useOutpost } from "@/lib/client";
import type { ThreadState } from "@/lib/types";
import { colors } from "@/theme";
import { HandPalm } from "./icons";
import { SMOOTH_OUT } from "./Motion";
import { DomeMark } from "./DomeMark";

const LABELS: Record<Exclude<ThreadState, "">, string> = { failed: "Failed", approval: "Needs approval", input: "Needs input", working: "Working", finished: "Finished responding" };

function Badge({ state }: { state: ThreadState }) {
  if (state === "approval" || state === "input") return <HandPalm size={9} weight="fill" color={colors.onInverse} />;
  return (
    <Svg width={9} height={9} viewBox="0 0 10 10" fill="none">
      {state === "failed" ? (
        <>
          <Path d="M5 2.15V5.5" stroke={colors.onInverse} strokeWidth={1.65} strokeLinecap="round" />
          <Circle cx={5} cy={7.75} r={0.9} fill={colors.onInverse} />
        </>
      ) : <Path d="M2.0 5.15L4.05 7.1L8.0 2.9" stroke={colors.onInverse} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />}
    </Svg>
  );
}

/**
 * The desktop's mark at the end of a thread row (desktop/src/ThreadStatusMark.jsx):
 * the logo in the Mac's accent, pulsing from its door, while the thread
 * works, otherwise still with a badge. Amber with a hand waits on you, red with an
 * exclamation failed, green with a check has a result you haven't read. A quiet
 * thread has no mark. `background` is the fill under the row.
 */
export function ThreadStatusMark({ state, background = colors.surface0 }: { state: ThreadState; background?: string }) {
  const accent = useOutpost().catalog?.accent || colors.ink;
  if (!state) return null;
  const tone = state === "working" ? accent : state === "finished" ? colors.success : state === "failed" ? colors.danger : colors.warning;
  return (
    <View style={styles.mark} accessible accessibilityLabel={LABELS[state]}>
      <DomeMark size={20} color={tone} working={state === "working"} />
      {state !== "working" && <View style={[styles.badge, { backgroundColor: tone, borderColor: background }]}><Badge state={state} /></View>}
    </View>
  );
}

const SWEEP_MS = 1680;
const REST_MS = 720;

/** The working row's shimmer: a soft band of light crosses the row's fill, then rests, every 2.4 seconds. */
export function RowShimmer({ active }: { active: boolean }) {
  const reduced = useReducedMotion();
  const [width, setWidth] = useState(0);
  const progress = useSharedValue(0);
  const running = active && !reduced;
  useEffect(() => {
    if (!running) return;
    progress.value = 0;
    progress.value = withRepeat(withSequence(withTiming(1, { duration: SWEEP_MS, easing: SMOOTH_OUT }), withDelay(REST_MS, withTiming(0, { duration: 0 }))), -1, false);
    return () => cancelAnimation(progress);
  }, [progress, running]);
  const sweep = useAnimatedStyle(() => ({ transform: [{ translateX: width * (progress.value * 2 - 1) }] }));
  if (!running) return null;
  return (
    <View style={styles.fill} pointerEvents="none" onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      {width > 0 && (
        <Animated.View style={[styles.fill, sweep]}>
          <Svg width="100%" height="100%">
            <Defs>
              <LinearGradient id="row-shimmer" x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0.2" stopColor={colors.ink} stopOpacity={0} />
                <Stop offset="0.5" stopColor={colors.ink} stopOpacity={0.07} />
                <Stop offset="0.8" stopColor={colors.ink} stopOpacity={0} />
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill="url(#row-shimmer)" />
          </Svg>
        </Animated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  mark: { width: 24, height: 24, alignItems: "center", justifyContent: "center" },
  badge: { position: "absolute", right: -2, bottom: -2, width: 16, height: 16, borderRadius: 8, borderWidth: 1.5, alignItems: "center", justifyContent: "center" },
  fill: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
});
