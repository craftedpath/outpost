import { accentColor } from "./accentColor.js";
import { FOLDER_COLORS, normalizeFolderColor } from "./folderOrganization.js";
import { routineOwnerValue } from "./routineSchedule.js";

// In FOLDER_COLORS order.
const folderTones = [
  accentColor("magenta").accent,
  accentColor("pistachio").accent,
  "var(--focus)",
  "var(--danger)",
  "var(--success)",
  `color-mix(in srgb, ${accentColor("indigo").accent} 60%, ${accentColor("magenta").accent})`,
  "color-mix(in srgb, var(--focus), var(--success))",
];

// The tokens the tones use, for the phone, which has no stylesheet to resolve them.
export const FOLDER_TONE_TOKENS = { ink: "#f0f0f0", focus: "#86aef6", danger: "#ef725f", success: "#86b98f" };

function mixHex(left, right, share) {
  const channel = (hex, at) => parseInt(hex.slice(at, at + 2), 16);
  return `#${[1, 3, 5].map((at) => Math.round(channel(left, at) * share + channel(right, at) * (1 - share)).toString(16).padStart(2, "0")).join("")}`;
}

const folderToneHexes = [
  accentColor("magenta").accent,
  accentColor("pistachio").accent,
  FOLDER_TONE_TOKENS.focus,
  FOLDER_TONE_TOKENS.danger,
  FOLDER_TONE_TOKENS.success,
  mixHex(accentColor("indigo").accent, accentColor("magenta").accent, 0.6),
  mixHex(FOLDER_TONE_TOKENS.focus, FOLDER_TONE_TOKENS.success, 0.5),
];

// A color the user or the agent chose wins. Otherwise use the same Project or
// unlinked folder identity as schedules. Starting or finishing another thread
// must never change a folder's color.
function folderToneIndex(place) {
  const chosen = normalizeFolderColor(place?.folderColor);
  if (chosen) return FOLDER_COLORS.findIndex((color) => color.id === chosen);
  const key = routineOwnerValue(place);
  let hash = 0;
  for (const char of key) hash = (31 * hash + char.charCodeAt(0)) >>> 0;
  return hash % folderTones.length;
}

export function runningFolderColor(place) {
  return `color-mix(in srgb, ${folderTones[folderToneIndex(place)]} 68%, var(--ink))`;
}

/** One of FOLDER_COLORS as it looks on a folder, for the Color menu. */
export function folderColorSwatch(id) {
  return runningFolderColor({ folderColor: id });
}

/** The same color as a plain hex. */
export function runningFolderHex(place) {
  return mixHex(folderToneHexes[folderToneIndex(place)], FOLDER_TONE_TOKENS.ink, 0.68);
}
