import Svg, { Circle, G } from "react-native-svg";

const RAY_ANGLES = Array.from({ length: 8 }, (_, index) => index * 45);
const RAY_DOT_DISTANCES = [6.6, 9.8];

/** The desktop's Agent mark (desktop/src/AgentIcon.jsx), sized and colored like a Phosphor icon. */
export function AgentIcon({ size = 16, color }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Circle cx={12} cy={12} r={2.8} fill={color} />
      {RAY_ANGLES.map((angle) => (
        <G key={angle} rotation={angle} origin="12, 12">
          {RAY_DOT_DISTANCES.map((distance) => <Circle key={distance} cx={12} cy={12 - distance} r={0.9} fill={color} />)}
        </G>
      ))}
    </Svg>
  );
}
