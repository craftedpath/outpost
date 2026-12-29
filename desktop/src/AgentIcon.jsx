const RAY_ANGLES = Array.from({ length: 8 }, (_, index) => index * 45);
const RAY_DOT_DISTANCES = [6.6, 9.8];

/**
 * Outpost's Agent mark: a solid core with eight rays of two dots each, on a 24px
 * grid. Takes `size` like Phosphor icons so it sits beside them in lists.
 */
export function AgentIcon({ size = 16, ...props }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" {...props}>
      <circle cx="12" cy="12" r="2.8" />
      {RAY_ANGLES.flatMap((angle) => RAY_DOT_DISTANCES.map((distance) => (
        <circle key={`${angle}-${distance}`} cx="12" cy={12 - distance} r="0.9" transform={`rotate(${angle} 12 12)`} />
      )))}
    </svg>
  );
}
