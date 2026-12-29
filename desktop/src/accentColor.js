/**
 * The accent colors a user can pick in Settings > Appearance. `--accent` paints
 * controls (toggles, the agent strip, selection) and things that want a look
 * (unread dots, counts, badges). `ink` is the color drawn on top of it.
 * Preview every option on the full app stage at /__qa/accent.
 */
export const ACCENT_COLORS = [
  { id: "white", label: "White", accent: "#f0f0f0", ink: "#0c0c0c", family: "neutral" },
  { id: "notion-blue", label: "Blue", accent: "#2383e2", ink: "#ffffff", family: "blue" },
  { id: "indigo", label: "Indigo", accent: "#5e6ad2", ink: "#ffffff", family: "blue" },
  { id: "magenta", label: "Magenta", accent: "#ff5fa8", ink: "#2e0618", family: "pink" },
  { id: "tangerine", label: "Tangerine", accent: "#ff9a3c", ink: "#2b1300", family: "warm" },
  { id: "gold", label: "Gold", accent: "#ffc94d", ink: "#2a1d00", family: "warm" },
  { id: "pistachio", label: "Pistachio", accent: "#b8e08e", ink: "#172509", family: "green" },
  { id: "lime", label: "Lime", accent: "#8cf55c", ink: "#0d1a07", family: "green" },
];

/** Browser runs that get their own color before colors repeat. */
export const AGENT_RUN_COLOR_COUNT = 4;
/** The order other runs take accent colors in, chosen so neighbours look nothing alike. */
const AGENT_RUN_COLOR_ORDER = ["notion-blue", "tangerine", "lime", "magenta", "white", "indigo", "gold", "pistachio"];

/**
 * The colors runs wear in the browser when several work at once. The first run
 * wears the user's accent; the others take accent colors from different color
 * families, so Blue never sits next to Indigo or Gold next to Tangerine.
 */
export function agentRunColors(id) {
  const chosen = accentColor(id);
  const colors = [chosen];
  for (const candidate of AGENT_RUN_COLOR_ORDER.map(accentColor)) {
    if (colors.length >= AGENT_RUN_COLOR_COUNT) break;
    if (!colors.some((color) => color.family === candidate.family)) colors.push(candidate);
  }
  return colors;
}

export const DEFAULT_ACCENT_COLOR = "white";

/** localStorage key so every window (browser, tray popover) paints the saved accent before React loads preferences. */
export const ACCENT_COLOR_STORAGE_KEY = "orbit-accent-color";

export function normalizeAccentColor(id) {
  return ACCENT_COLORS.some((color) => color.id === id) ? id : DEFAULT_ACCENT_COLOR;
}

export function accentColor(id) {
  return ACCENT_COLORS.find((color) => color.id === normalizeAccentColor(id));
}

/**
 * Sets the accent and the browser run colors on the root element. `--toggle-on`
 * is declared on :root as var(--accent), so it follows without being set here.
 */
export function applyAccentColor(id, root = globalThis.document?.documentElement) {
  if (!root) return;
  const color = accentColor(id);
  root.style.setProperty("--accent", color.accent);
  root.style.setProperty("--accent-ink", color.ink);
  agentRunColors(color.id).forEach((run, index) => {
    root.style.setProperty(`--agent-run-${index + 1}`, run.accent);
    root.style.setProperty(`--agent-run-${index + 1}-ink`, run.ink);
  });
  root.dataset.accent = color.id;
}

export function storedAccentColor(storage = globalThis.localStorage) {
  try {
    return normalizeAccentColor(storage?.getItem(ACCENT_COLOR_STORAGE_KEY));
  } catch {
    return DEFAULT_ACCENT_COLOR;
  }
}

export function storeAccentColor(id, storage = globalThis.localStorage) {
  try {
    storage?.setItem(ACCENT_COLOR_STORAGE_KEY, normalizeAccentColor(id));
  } catch {
    // Private or full storage only costs the early paint; preferences still hold the choice.
  }
}
