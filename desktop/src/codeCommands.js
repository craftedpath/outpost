/**
 * Command presets belong to one codebase record (`codebase.commandPresets`).
 * Each is a shell line the user runs often, such as `npm run dev` or
 * `nvm use && npm run dev`. Running one opens a Terminal tab in that folder
 * and types the line, the same as the user typing it.
 */

const PACKAGE_RUNNERS = {
  npm: (script) => `npm run ${script}`,
  pnpm: (script) => `pnpm ${script}`,
  yarn: (script) => `yarn ${script}`,
  bun: (script) => `bun run ${script}`,
};

export function makeCommandPresetId(now = Date.now()) {
  return `command-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Commands have no separate name; a preset is always shown as its command. */
export function commandPresetLabel(preset) {
  return String(preset?.command || "").trim();
}

export function normalizeCommandPresets(presets = []) {
  const seen = new Set();
  const list = [];
  for (const item of Array.isArray(presets) ? presets : []) {
    const command = String(item?.command || "").trim();
    const id = String(item?.id || "").trim();
    if (!command || !id || seen.has(id)) continue;
    seen.add(id);
    list.push({ id, command });
  }
  return list;
}

/** Saving a command that is already saved keeps the one copy. */
export function addCommandPreset(presets, { command = "" } = {}, id = makeCommandPresetId()) {
  const next = String(command).trim();
  const list = normalizeCommandPresets(presets);
  if (!next || list.some((preset) => preset.command === next)) return list;
  return normalizeCommandPresets([...list, { id, command: next }]);
}

export function removeCommandPreset(presets, id) {
  return normalizeCommandPresets(presets).filter((preset) => preset.id !== id);
}

/** `packageManager: "pnpm@9.1.0"` picks the runner; npm otherwise. */
function packageRunner(manifest) {
  const name = String(manifest?.packageManager || "").split("@")[0].trim();
  return PACKAGE_RUNNERS[name] || PACKAGE_RUNNERS.npm;
}

/**
 * Suggestions from the codebase's package.json scripts that are not saved yet.
 * Bad or missing JSON gives none.
 */
export function packageScriptSuggestions(packageJson, presets = []) {
  if (!packageJson) return [];
  let manifest;
  try {
    manifest = JSON.parse(String(packageJson || ""));
  } catch {
    return [];
  }
  const scripts = manifest?.scripts && typeof manifest.scripts === "object" ? manifest.scripts : {};
  const run = packageRunner(manifest);
  const saved = new Set(normalizeCommandPresets(presets).map((preset) => preset.command));
  return Object.keys(scripts)
    .filter((script) => typeof scripts[script] === "string" && script.trim())
    .map((script) => ({ command: run(script) }))
    .filter((suggestion) => !saved.has(suggestion.command));
}

/**
 * Suggestions from the codebase's composer.json scripts that are not saved yet,
 * run as `composer run <name>`. Composer's own event hooks (pre-* and post-*)
 * are left out because nobody runs them by hand. Bad or missing JSON gives none.
 */
export function composerScriptSuggestions(composerJson, presets = []) {
  if (!composerJson) return [];
  let manifest;
  try {
    manifest = JSON.parse(String(composerJson || ""));
  } catch {
    return [];
  }
  const scripts = manifest?.scripts && typeof manifest.scripts === "object" ? manifest.scripts : {};
  const saved = new Set(normalizeCommandPresets(presets).map((preset) => preset.command));
  return Object.keys(scripts)
    .filter((script) => script.trim() && !/^(pre|post)-/.test(script) && (typeof scripts[script] === "string" || Array.isArray(scripts[script])))
    .map((script) => ({ command: `composer run ${script}` }))
    .filter((suggestion) => !saved.has(suggestion.command));
}

/** Whether Run has anything to offer in a folder: a saved or recent command, or a package.json or composer.json script. */
export function codebaseCanRun({ presets = [], recent = [], packageJson = "", composerJson = "" } = {}) {
  return normalizeCommandPresets(presets).length > 0
    || recordRecentCommand(recent).length > 0
    || packageScriptSuggestions(packageJson).length > 0
    || composerScriptSuggestions(composerJson).length > 0;
}

const RECENT_COMMAND_LIMIT = 5;

/** The codebase's recently run command lines, newest first, without repeats. */
export function recordRecentCommand(recent = [], command = "", limit = RECENT_COMMAND_LIMIT) {
  const next = String(command || "").trim();
  const list = (Array.isArray(recent) ? recent : []).map((item) => String(item || "").trim()).filter(Boolean);
  if (!next) return list.slice(0, limit);
  return [next, ...list.filter((item) => item !== next)].slice(0, limit);
}

/**
 * Groups for the Run picker: Recent first, then Saved commands, then
 * package.json and composer.json scripts that are not saved, all filtered by the search text. A
 * command shows once, in the first group that has it; a recent row keeps its
 * saved or script identity so its save and remove actions still apply. A
 * search that is not already listed becomes a runnable row after any matches.
 * Scripts and typed lines get stable ids so a second click shows their open
 * Terminal tab instead of starting them again.
 */
export function runPickerEntries(presets = [], packageJson = "", runningPresetIds = [], query = "", recent = [], composerJson = "") {
  const running = new Set(runningPresetIds);
  const typed = String(query || "").trim();
  const needle = typed.toLowerCase();
  const matches = (command) => !needle || command.toLowerCase().includes(needle);
  const savedAll = normalizeCommandPresets(presets).map((preset) => ({ ...preset, source: "saved" }));
  const scriptsAll = packageScriptSuggestions(packageJson, presets).map((suggestion) => ({ id: `script:${suggestion.command}`, command: suggestion.command, source: "package" }));
  const composerAll = composerScriptSuggestions(composerJson, presets).map((suggestion) => ({ id: `script:${suggestion.command}`, command: suggestion.command, source: "composer" }));
  const known = new Map([...scriptsAll, ...composerAll, ...savedAll].map((entry) => [entry.command, entry]));
  const recentAll = recordRecentCommand(recent, "").map((command) => known.get(command) || { id: `adhoc:${command}`, command, source: "typed" });
  const shown = new Set();
  const take = (entries) => entries
    .filter((entry) => matches(entry.command) && !shown.has(entry.command))
    .map((entry) => {
      shown.add(entry.command);
      return { ...entry, running: running.has(entry.id) };
    });
  const groups = [
    { id: "saved", label: "Saved", entries: take(savedAll) },
    { id: "recent", label: "Recent", entries: take(recentAll) },
    { id: "package", label: "package.json", entries: take(scriptsAll) },
    { id: "composer", label: "composer.json", entries: take(composerAll) },
  ];
  const adhocId = `adhoc:${typed}`;
  if (typed && !known.has(typed) && !recentAll.some((entry) => entry.command === typed)) {
    groups.push({ id: "typed", label: "", entries: [{ id: adhocId, command: typed, source: "typed", running: running.has(adhocId) }] });
  }
  return groups.filter((group) => group.entries.length);
}

/** Enter in the PTY; a trailing newline in the preset would run it twice. */
/** Ctrl+C, sent before a rerun so a command still running stops first. */
export const COMMAND_INTERRUPT = "\x03";

export function commandTerminalInput(command) {
  return `${String(command || "").replace(/[\r\n]+$/, "")}\r`;
}
