import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  ACCENT_COLORS,
  ACCENT_COLOR_STORAGE_KEY,
  DEFAULT_ACCENT_COLOR,
  accentColor,
  agentRunColors,
  AGENT_RUN_COLOR_COUNT,
  applyAccentColor,
  normalizeAccentColor,
  storeAccentColor,
  storedAccentColor,
} from "../src/accentColor.js";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

function fakeRoot() {
  const values = {};
  return { values, dataset: {}, style: { setProperty: (name, value) => { values[name] = value; } } };
}

function fakeStorage(initial = {}) {
  const items = { ...initial };
  return { items, getItem: (key) => items[key] ?? null, setItem: (key, value) => { items[key] = value; } };
}

test("Settings offers eight accent colors and defaults to White", () => {
  assert.equal(ACCENT_COLORS.length, 8);
  assert.equal(new Set(ACCENT_COLORS.map((color) => color.id)).size, 8);
  assert.equal(DEFAULT_ACCENT_COLOR, "white");
  assert.equal(ACCENT_COLORS[0].id, "white", "White leads the list");
  assert.equal(accentColor(DEFAULT_ACCENT_COLOR).accent, "#f0f0f0");
  assert.equal(accentColor("notion-blue").accent, "#2383e2");
  for (const color of ACCENT_COLORS) {
    assert.match(color.accent, /^#[0-9a-f]{6}$/);
    assert.match(color.ink, /^#[0-9a-f]{6}$/);
    assert.ok(color.label);
  }
});

test("the stylesheet's first paint matches the default color", async () => {
  const styles = await read("../src/styles.css");
  assert.match(styles, /^ {2}--accent: #f0f0f0;$/m);
  assert.match(styles, /^ {2}--accent-ink: #0c0c0c;$/m);
  assert.doesNotMatch(styles, /--attention/, "one accent covers controls and unread marks");
});

test("unknown or missing colors fall back to the default", () => {
  assert.equal(normalizeAccentColor("lime"), "lime");
  assert.equal(normalizeAccentColor("chartreuse"), DEFAULT_ACCENT_COLOR);
  assert.equal(normalizeAccentColor(undefined), DEFAULT_ACCENT_COLOR);
  assert.equal(accentColor("nope").id, DEFAULT_ACCENT_COLOR);
});

test("applying a color sets the accent pair on the root", () => {
  const root = fakeRoot();
  applyAccentColor("gold", root);
  assert.equal(root.values["--accent"], "#ffc94d");
  assert.equal(root.values["--accent-ink"], "#2a1d00");
  assert.equal(root.values["--agent-run-1"], "#ffc94d", "the first browser run wears the accent");
  assert.equal(root.values["--agent-run-1-ink"], "#2a1d00");
  assert.equal(root.values["--agent-run-2"], "#2383e2");
  assert.equal(root.dataset.accent, "gold");
  applyAccentColor("bogus", root);
  assert.equal(root.values["--accent"], "#f0f0f0");
});

test("the choice is mirrored to localStorage for other windows and the next launch", () => {
  const storage = fakeStorage();
  assert.equal(storedAccentColor(storage), DEFAULT_ACCENT_COLOR);
  storeAccentColor("indigo", storage);
  assert.equal(storage.items[ACCENT_COLOR_STORAGE_KEY], "indigo");
  assert.equal(storedAccentColor(storage), "indigo");
  assert.equal(storedAccentColor({ getItem: () => { throw new Error("blocked"); } }), DEFAULT_ACCENT_COLOR);
});

test("the app saves accentColor as a preference and paints it once hydrated", async () => {
  const [app, main] = await Promise.all([read("../src/App.jsx"), read("../src/main.jsx")]);
  assert.match(app, /accentColor: DEFAULT_ACCENT_COLOR,/);
  assert.match(app, /accentColor: normalizeAccentColor\(rest\.accentColor\),/);
  assert.match(app, /if \(!hydrated\) return;\s*applyAccentColor\(preferences\.accentColor\);\s*if \(!ISOLATED_PREVIEW_FIXTURE\) storeAccentColor\(preferences\.accentColor\);/, "the preview paints its accent without changing the saved preference");
  assert.match(main, /applyAccentColor\(storedAccentColor\(\)\);/, "every window paints the saved color before React");
  assert.match(main, /event\.key === ACCENT_COLOR_STORAGE_KEY/, "and follows a change made in another window");
});

test("Settings > Appearance picks the accent from the same list", async () => {
  const settings = await read("../src/AppSettingsModal.jsx");
  assert.match(settings, /\{ id: "appearance", label: "Appearance", icon: Palette \},\s*\{ id: "notifications"/);
  assert.match(settings, /<AccentColorRow value=\{preferences\.accentColor\} onChange=\{\(value\) => onPreferenceChange\("accentColor", value\)\} \/>/);
  assert.match(settings, /ACCENT_COLORS\.map/);
  assert.match(settings, /role="radiogroup" aria-label="Accent color"/);
});

test("the usage warning stays lime and Full access stays warning amber, whatever the accent", async () => {
  const styles = await read("../src/styles.css");
  const rule = (selector) => styles.split("\n").find((line) => line.startsWith(`${selector} {`)) || "";
  assert.match(styles, /^ {2}--warning: #f2b544;$/m);
  assert.match(styles, /^ {2}--usage-warn: #8cf55c;$/m);
  for (const selector of [".composer-usage.is-warn .composer-usage__ring-fill", ".usage-popover__alert.is-warn", ".usage-meter.is-warn .usage-meter__fill", ".usage-meter.is-warn .usage-meter__value"]) {
    assert.match(rule(selector), /var\(--usage-warn\)/, `${selector} is lime`);
  }
  for (const selector of [".composer-permissions.is-full .composer-permissions__trigger", ".composer-permissions__menu > button.is-full:hover"]) {
    assert.match(rule(selector), /var\(--warning\)/, `${selector} is warning amber`);
  }
  // The popover's main button is an ordinary accent button, not a warning.
  const warnings = styles.replace(/^\.usage-popover__action\.is-primary[^\n]*$/gm, "");
  assert.doesNotMatch(warnings, /(usage|composer-permissions)[^{]*\{[^}]*var\(--accent\)/, "neither follows the accent setting");
});

test("browser runs wear the accent first, then accent colors from other families", () => {
  for (const color of ACCENT_COLORS) {
    const runs = agentRunColors(color.id);
    assert.equal(runs.length, AGENT_RUN_COLOR_COUNT);
    assert.equal(runs[0].id, color.id, `${color.label} users see their own accent on the first run`);
    assert.equal(new Set(runs.map((run) => run.family)).size, runs.length, `${color.label}: no two runs share a color family`);
  }
  assert.deepEqual(agentRunColors("white").map((run) => run.id), ["white", "notion-blue", "tangerine", "lime"]);
  assert.deepEqual(agentRunColors("indigo").map((run) => run.id), ["indigo", "tangerine", "lime", "magenta"], "Indigo users never get Blue as a second run");
  assert.deepEqual(agentRunColors("gold").map((run) => run.id), ["gold", "notion-blue", "lime", "magenta"]);
});
