import { DOME_VIEW_BOX, DOME_WAVES } from "./domeTiles.js";

/**
 * The app's logo: a tiled dome with an arched door. With `working` the door
 * lights first, light spreads from it over the dome, and the door goes dark
 * again. At rest, and under reduced motion, the door is lit in a dimmed dome.
 * `small` draws fewer, larger tiles, for places under about 32px.
 * Drawn in `currentColor` and sized by its caller's class.
 */
export function DomeMark({ className = "", working = false, small = false }) {
  return (
    <svg className={`dome-mark${working ? " is-working" : ""}${small ? " is-small" : ""} ${className}`.trim()} viewBox={DOME_VIEW_BOX} fill="currentColor" aria-hidden="true" focusable="false">
      {DOME_WAVES[small ? "small" : "full"].map((wave) => (
        <g key={wave.key} className={wave.door ? "dome-mark__door" : "dome-mark__dome"} style={working ? { animationDelay: `${wave.delay}ms` } : undefined}>
          {wave.tiles.map((tile) => <path key={tile.d} d={tile.d} fillOpacity={tile.shade} />)}
        </g>
      ))}
    </svg>
  );
}
