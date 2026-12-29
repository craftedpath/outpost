import { useEffect } from "react";
import Animated, { cancelAnimation, Easing, ReduceMotion, useAnimatedProps, useReducedMotion, useSharedValue, withRepeat, withTiming, type SharedValue } from "react-native-reanimated";
import Svg, { G, Path } from "react-native-svg";
import { DOME_VIEW_BOX, DOME_WAVES, PULSE_MS, type DomeWave } from "@/lib/domeTiles";
import { colors } from "@/theme";

const AnimatedG = Animated.createAnimatedComponent(G);

// The same light levels and timing as the dome-mark keyframes in desktop/src/styles.css.
const DOOR_DARK = 0.06;
const SMALL_UNDER = 32;

function ease(value: number) {
  "worklet";
  const t = Math.min(1, Math.max(0, value));
  return t * t * (3 - 2 * t);
}

/** Up over `rise`, held until `hold`, then down by `end`; all shares of one pulse. */
function lightAt(p: number, rise: number, hold: number, end: number) {
  "worklet";
  return p < rise ? ease(p / rise) : 1 - ease((p - hold) / (end - hold));
}

function Tiles({ wave, color }: { wave: DomeWave; color: string }) {
  return wave.tiles.map((tile) => <Path key={tile.d} d={tile.d} fill={color} fillOpacity={tile.shade} />);
}

function Wave({ wave, color, clock, dim }: { wave: DomeWave; color: string; clock: SharedValue<number>; dim: number }) {
  const { door, delay } = wave;
  const props = useAnimatedProps(() => {
    const p = (clock.value + 1 - delay / PULSE_MS) % 1;
    return { opacity: door ? DOOR_DARK + (1 - DOOR_DARK) * lightAt(p, 0.09, 0.64, 0.88) : dim + (1 - dim) * lightAt(p, 0.12, 0.12, 0.48) };
  });
  return <AnimatedG animatedProps={props}><Tiles wave={wave} color={color} /></AnimatedG>;
}

/**
 * The app's logo: a tiled dome with an arched door. With `working` the door
 * lights first, light spreads from it over the dome, and the door goes dark
 * again. At rest, and under reduced motion, the door is lit in a dimmed dome.
 */
export function DomeMark({ size = 56, color = colors.ink, working = false }: { size?: number; color?: string; working?: boolean }) {
  const reduced = useReducedMotion();
  const animate = working && !reduced;
  const small = size < SMALL_UNDER;
  const dim = small ? 0.46 : 0.32;
  const clock = useSharedValue(0);
  useEffect(() => {
    if (!animate) return;
    clock.value = 0;
    clock.value = withRepeat(withTiming(1, { duration: PULSE_MS, easing: Easing.linear, reduceMotion: ReduceMotion.System }), -1, false);
    return () => cancelAnimation(clock);
  }, [animate, clock]);
  return (
    <Svg width={size} height={size} viewBox={DOME_VIEW_BOX}>
      {DOME_WAVES[small ? "small" : "full"].map((wave) => animate
        ? <Wave key={wave.key} wave={wave} color={color} clock={clock} dim={dim} />
        : <G key={wave.key} opacity={wave.door ? 1 : dim}><Tiles wave={wave} color={color} /></G>)}
    </Svg>
  );
}
