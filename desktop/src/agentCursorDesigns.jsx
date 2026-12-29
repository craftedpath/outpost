import { DomeMark } from "./DomeMark.jsx";

/**
 * Agent cursor designs. Each glyph draws with its hotspot at (0, 0), the
 * point where the agent's click lands. `trail` adds that many fading dots that
 * follow the cursor on slower curves. Styles live under `.agent-cursor--{id}`.
 */
/** Rounded pointer with a notched tail. The tip vertex sits at (3, 3). */
const POINTER_PATH = "M3 3 L23.4 14.8 L13 17.2 L7.5 25.8 Z";

/**
 * The agent pointer as a small icon in the current text color, for tabs a run is
 * using. `dot` adds a superscript accent dot in the empty top-right corner.
 */
export function AgentCursorIcon({ size = 14, dot = false }) {
  return (
    <svg className="agent-cursor-icon" width={size} height={size} viewBox="1 1 25 27" overflow="visible" aria-hidden="true">
      <path d={POINTER_PATH} fill="currentColor" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" />
      {dot && <circle className="agent-cursor-icon__dot" cx="23.5" cy="3.5" r="4" />}
    </svg>
  );
}

function Arrow() {
  return (
    <svg className="agent-cursor__arrow" width="27" height="29" viewBox="0 0 27 29">
      <path className="agent-cursor__arrow-edge" d={POINTER_PATH} />
      <path className="agent-cursor__arrow-body" d={POINTER_PATH} />
    </svg>
  );
}

export const AGENT_CURSOR_DESIGNS = [
  {
    id: "arrow",
    name: "Classic",
    note: "Dark pointer with a white edge, like a system cursor. Reads on any page.",
    Glyph: () => <Arrow />,
  },
  {
    id: "tag",
    name: "Name tag",
    note: "Pointer with an Outpost label, like a collaborator in Figma. Makes it clear the agent is driving.",
    Glyph: ({ label = "Outpost" }) => (
      <>
        <Arrow />
        <span className="agent-cursor__tag">{label}</span>
      </>
    ),
  },
  {
    id: "mark",
    name: "Logo",
    note: "Light pointer with a dark edge and the logo riding beside it.",
    Glyph: () => (
      <>
        <Arrow />
        <span className="agent-cursor__badge"><DomeMark small /></span>
      </>
    ),
  },
  {
    id: "beacon",
    name: "Beacon",
    note: "A dot instead of a pointer, with a slow pulse at rest. Quiet, and clearly not your mouse.",
    Glyph: () => (
      <span className="agent-cursor__beacon">
        <span className="agent-cursor__beacon-halo" />
        <span className="agent-cursor__beacon-core" />
      </span>
    ),
  },
  {
    id: "outline",
    name: "Outline",
    note: "White pointer with a hairline edge. Stays out of the way on busy pages.",
    Glyph: () => <Arrow />,
  },
  {
    id: "comet",
    name: "Comet",
    note: "Dark pointer with a short fading trail that shows where it came from.",
    trail: 6,
    Glyph: () => <Arrow />,
  },
];

export const DEFAULT_AGENT_CURSOR_DESIGN = "tag";

export function agentCursorDesign(id) {
  return AGENT_CURSOR_DESIGNS.find((design) => design.id === id)
    || AGENT_CURSOR_DESIGNS.find((design) => design.id === DEFAULT_AGENT_CURSOR_DESIGN);
}
