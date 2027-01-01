import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const bundle = await build({
  stdin: {
    contents: 'export { ModelSettings } from "./ModelSettings.jsx"; export { AppSettingsNav, AppSettingsPane } from "./AppSettingsModal.jsx";',
    resolveDir: new URL("../src/", import.meta.url).pathname,
  },
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
  jsx: "automatic",
  loader: { ".css": "empty", ".svg": "text", ".png": "empty" },
  mainFields: ["module", "main"],
  external: ["react", "react/*", "react-dom", "react-dom/*"],
});
const module = { exports: {} };
const nodeRequire = createRequire(import.meta.url);
// Closed menus render into a portal on document.body; server rendering has no body, so portals render nothing.
const requireForRender = (id) => (id === "react-dom" ? { ...nodeRequire("react-dom"), createPortal: () => null } : nodeRequire(id));
runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports, require: requireForRender, window: {}, document: { body: {}, addEventListener() {}, removeEventListener() {} }, globalThis: {}, console, URL, setTimeout, clearTimeout });
const { ModelSettings, AppSettingsNav, AppSettingsPane } = module.exports;

const CLAUDE_CODE = { id: "claude-code", label: "Claude Code", models: [{ value: "opus", label: "Opus" }, { value: "sonnet", label: "Sonnet" }] };
const ANTHROPIC = { id: "anthropic", label: "Anthropic", models: [{ value: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" }] };

function renderModels({ providerId = "claude-code", model = "opus", groups = [CLAUDE_CODE, ANTHROPIC], preferences = {}, antigravity = { installed: true, signedIn: true } } = {}) {
  return renderToStaticMarkup(createElement(ModelSettings, {
    aiConnection: { providerId, model, providerGroups: groups, savedProviderIds: groups.map((group) => group.id), antigravity },
    modelGroups: groups,
    preferences: { reasoningEffort: "medium", workingSend: "queue", ...preferences },
    onPreferenceChange: () => {},
    onAgentModelChange: () => {},
    onOpenProviders: () => {},
  }));
}

const textOf = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

test("Desktop Models renders New threads, Image generation, Usage limits, and Composer without Browser copy", () => {
  const text = textOf(renderModels());
  const order = ["Models", "Providers", "New threads", "Agent model", "Folder model", "Effort", "Image generation", "Default image provider", "Usage limits", "Fallback", "Add fallback", "Composer", "Suggested replies", "Enter while a run works"];
  let at = -1;
  for (const label of order) {
    const next = text.indexOf(label, at + 1);
    assert.ok(next > at, `${label} comes after the row before it`);
    at = next;
  }
  assert.doesNotMatch(text, /Answers and planning|How hard it tries|Ask before a task spends more than|Outpost credits|Making images/);
});

test("Desktop Models renders configured fallbacks and hides Image generation without Antigravity", () => {
  const text = textOf(renderModels({
    antigravity: null,
    preferences: { modelFallbacks: [{ providerId: "anthropic", model: "claude-sonnet-5-5" }] },
  }));
  assert.doesNotMatch(text, /Image generation/);
  assert.match(text, /Fallback .* Claude Sonnet 5\.5/);
  assert.match(text, /Add another/);
});

test("Desktop Settings nav lists Providers and Models, and omits Plan & Credits", () => {
  const text = textOf(renderToStaticMarkup(createElement(AppSettingsNav, {
    section: "providers",
    onSectionChange: () => {},
    onClose: () => {},
  })));
  assert.match(text, /Agent Memory/);
  assert.match(text, /Providers Models/);
  assert.match(text, /Permissions Secrets Browser Use Computer Use Dictation Folders/);
  assert.match(text, /Appearance Notifications Mobile Usage Keyboard Shortcuts/);
  assert.doesNotMatch(text, /Plan & Credits/);
});

test("Desktop Settings Providers lists Subscriptions, API keys, and Model hosts without Outpost Plan", () => {
  const text = textOf(renderToStaticMarkup(createElement(AppSettingsPane, {
    section: "providers",
    onSectionChange: () => {},
    onClose: () => {},
    connection: {},
    configState: { saving: false, error: "" },
    preferences: {},
    onPreferenceChange: () => {},
    aiConnection: {
      providerId: "claude-code",
      model: "opus",
      configured: true,
      providerGroups: [CLAUDE_CODE],
      savedProviderIds: ["claude-code"],
      claudeCode: { installed: true, signedIn: true, version: "2.4.1" },
      antigravity: { installed: true, signedIn: false, version: "1.5.9" },
    },
    aiProviderDraft: "claude-code",
    aiApiKey: "",
    aiConfigState: { saving: false, error: "" },
    usageSource: "claude-code",
    fireworksUsagePeriod: "month",
    fireworksUsageDates: { start: "", end: "" },
    fireworksUsageState: { loading: false, error: "", data: null },
    codexUsageState: { loading: false, error: "", data: null },
    openRouterUsageState: { loading: false, error: "", data: null },
    claudeCodeUsageState: { loading: false, error: "", data: null },
  })));
  assert.match(text, /Subscriptions Claude Code .* Google Antigravity .* OpenAI Codex/);
  assert.match(text, /API keys Anthropic .* OpenAI .* Google .* Meta/);
  assert.match(text, /Model hosts Fireworks AI .* OpenRouter/);
  assert.doesNotMatch(text, /Outpost Free|Outpost credits|Add an account/);
});
