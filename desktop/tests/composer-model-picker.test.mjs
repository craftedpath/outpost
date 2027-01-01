import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { filterComposerModelGroups } from "../src/composerModelSearch.js";
import {
  FAVORITES_PROVIDER_ID,
  isFavoriteModel,
  moveFavoriteModel,
  normalizeFavoriteModels,
  resolveFavoriteModelItems,
  toggleFavoriteModel,
} from "../src/modelFavorites.js";

const groups = [
  {
    id: "codex",
    label: "Codex Account",
    models: [
      { value: "gpt-5.6-sol", label: "GPT-5.6 Sol", description: "Highest capability for complex work" },
      { value: "gpt-5.6-luna", label: "GPT-5.6 Luna", description: "Fastest option for lighter tasks" },
    ],
  },
  {
    id: "fireworks",
    label: "Fireworks AI",
    models: [
      { value: "accounts/fireworks/models/glm-5p3-flash", label: "GLM 5.3 Flash", description: "Vision + tools" },
    ],
  },
];

test("model search filters names, descriptions, and identifiers without empty provider sections", () => {
  assert.deepEqual(filterComposerModelGroups(groups, "fast"), [
    { ...groups[0], models: [groups[0].models[1]] },
  ]);
  assert.deepEqual(filterComposerModelGroups(groups, "VISION"), [
    { ...groups[1], models: [groups[1].models[0]] },
  ]);
  assert.deepEqual(filterComposerModelGroups(groups, "glm-5p3"), [
    { ...groups[1], models: [groups[1].models[0]] },
  ]);
});

test("model search keeps every model when the provider matches", () => {
  assert.deepEqual(filterComposerModelGroups(groups, "codex account"), [groups[0]]);
});

test("blank model search preserves the original grouped catalog", () => {
  assert.equal(filterComposerModelGroups(groups, "  "), groups);
});

test("a provider id filters the catalog before search", () => {
  assert.deepEqual(filterComposerModelGroups(groups, "", "fireworks"), [groups[1]]);
  assert.deepEqual(filterComposerModelGroups(groups, "fast", "codex"), [
    { ...groups[0], models: [groups[0].models[1]] },
  ]);
  assert.deepEqual(filterComposerModelGroups(groups, "fast", "fireworks"), []);
});

// The model list lives in ModelCatalog, which the composer's model pane and the Settings model picker share.
const [composerPicker, modelCatalog, settingsModelSearch] = await Promise.all([
  readFile(new URL("../src/ComposerModelPicker.jsx", import.meta.url), "utf8"),
  readFile(new URL("../src/ModelCatalog.jsx", import.meta.url), "utf8"),
  readFile(new URL("../src/SettingsModelSearch.jsx", import.meta.url), "utf8"),
]);
const picker = `${composerPicker}\n${modelCatalog}`;

test("the composer and the Settings model picker share one model menu", () => {
  assert.match(composerPicker, /<ModelCatalog[\s\S]*onSelect=/);
  assert.match(settingsModelSearch, /variant === "select" \? <ModelSelect/);
  assert.match(settingsModelSearch, /<ModelCatalog[\s\S]*clearOption=/);
  assert.doesNotMatch(composerPicker, /composer-model-picker__providers/, "the provider rail is drawn only by ModelCatalog");
});
test("Fast uses the approved 12px filled bolt without changing the 14px chevron", () => {
  assert.match(composerPicker, /<Lightning size=\{12\} weight="fill"/);
  assert.match(composerPicker, /<CaretDown size=\{14\} weight="bold"/);
});

test("Speed only appears when Fast can be selected", () => {
  assert.match(composerPicker, /const showSpeed = Boolean\(selected\) && supportsFast;/);
  assert.match(composerPicker, /\{showSpeed && <button type="button" className=\{pane === "speed"/);
  assert.match(composerPicker, /const pane = \(requestedPane === "speed" && !showSpeed\) \|\| \(requestedPane === "effort" && !showEffort\) \? null : requestedPane;/);
  assert.match(composerPicker, /\{showEffort && <button type="button" className=\{pane === "effort"/);
  assert.doesNotMatch(composerPicker, /Not available|speed-note/);
});

const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");

test("the model pane has an icon-only provider rail that filters the list", () => {
  assert.match(picker, /<MotionTabs className="composer-model-picker__providers"/);
  assert.match(picker, /aria-label="Filter by provider"/);
  assert.match(picker, /<ProviderIcon providerId=\{group\.id\} fallback=\{<Cpu size=\{20\} aria-hidden="true" \/>\} \/>/);
  assert.match(picker, /onClick=\{\(\) => setProviderFilter\(group\.id\)\}/);
  assert.match(picker, /hasProviderRail && \(/);
  assert.match(picker, /hasProviderRail && !modelSearchOpen/);
  assert.match(picker, /modelSearchOpen \? modelQuery : ""/);
  assert.match(picker, /className=\{`composer-model-picker__catalog\$\{modelSearchOpen \? " is-searching" : ""\}`\}/);
  assert.match(picker, /MagnifyingGlass size=\{16\}/);
  assert.match(picker, /composer-model-picker__search[\s\S]*composer-model-picker__providers[\s\S]*composer-model-picker__models[\s\S]*composer-model-picker__option-list/);
  assert.match(picker, /className=\{`composer-model-picker__options\$\{pane === "model" \? " is-models" : pane === "speed" \? " is-speed" : ""\}`\}/);
  assert.match(styles, /\.composer-model-picker__providers\.outpost-motion-tabs \{ flex: none; width: 46px;[^}]*flex-direction: column;[^}]*backdrop-filter: blur\(16px\) saturate\(140%\)/);
  assert.doesNotMatch(styles, /\.composer-model-picker__providers[^{]*\{[^}]*border-right/);
  assert.match(styles, /\.composer-model-picker__providers\.outpost-motion-tabs > \.t-tab \{[^}]*width: 32px; height: 32px; aspect-ratio: 1;[^}]*border-radius: var\(--radius\)/);
  assert.match(styles, /\.composer-model-picker__providers\.outpost-motion-tabs > \.t-tabs-pill \{ background: var\(--fill\); border-radius: var\(--radius\); \}/);
  assert.match(styles, /\.composer-model-picker__providers img, \.composer-model-picker__providers svg \{ width: 20px; height: 20px;/);
  assert.match(styles, /\.composer-model-picker__options \{[^}]*width: 310px; max-height: min\(330px, 50vh\)/);
  assert.doesNotMatch(styles, /\.composer-model-picker__options \{[^}]*[^-]height: min\(330px, 50vh\)/);
  assert.match(styles, /\.composer-model-picker__options\.is-models \{ height: min\(330px, 50vh\); background: transparent; \}/);
  assert.match(styles, /\.composer-model-picker__models \{[^}]*background: var\(--surface-popup\)/);
  assert.doesNotMatch(styles, /\.composer-model-picker__options\.is-models \{ width: 348px; \}/);
  assert.match(picker, /composer-model-picker__search-open/);
  assert.match(picker, /composer-model-picker__search-close/);
  assert.match(picker, /aria-label=\{hasProviderRail \? "Close search" : "Clear search"\}/);
  assert.match(picker, /const modelSearchOpen = groups.length === 1 \|\| requestedModelSearchOpen/);
  assert.match(picker, /setModelSearchOpen\(true\)/);
  assert.match(picker, /setModelSearchOpen\(false\)/);
  assert.match(picker, /inert=\{modelSearchOpen \|\| undefined\}/);
  assert.match(styles, /\.composer-model-picker__search \{[^}]*left: 11px;[^}]*width: 24px; height: 24px;/);
  assert.match(styles, /\.composer-model-picker__search\.is-open \{[^}]*width: calc\(100% - 22px\)/);
  assert.doesNotMatch(styles, /\.composer-model-picker__catalog\.is-searching \.composer-model-picker__search \{[^}]*left:\s*auto/);
  assert.match(styles, /\.composer-model-picker__search > svg \{[^}]*top: 4\.5px; left: 4\.5px/);
  assert.match(styles, /\.composer-model-picker__search \{[^}]*--morph-close-dur/);
  assert.match(styles, /\.composer-model-picker__search\.is-open \{[^}]*--morph-open-dur/);
  assert.match(styles, /\.composer-model-picker__search::after \{[^}]*height: 1px;[^}]*background: var\(--line\)/);
  assert.match(styles, /\.composer-model-picker__catalog\.is-searching \.composer-model-picker__providers\.outpost-motion-tabs \{ width: 0;/);
  assert.match(styles, /\.composer-model-picker__search\.is-open \{[^}]*height: 36px; padding: 0 28px 0 32px; align-items: flex-start/);
  assert.match(styles, /\.composer-model-picker__search \{[^}]*user-select: none/);
  assert.match(styles, /\.composer-model-picker__search-close \{[^}]*right: 4\.5px/);
  assert.match(styles, /\.composer-model-picker__search \.ow-input \{[^}]*width: auto;[^}]*border-radius: 0/);
  assert.match(styles, /\.composer-model-picker__search\.is-open \.ow-input \{[^}]*min-height: 24px; height: 24px;[^}]*line-height: 24px/);
  assert.match(styles, /\.composer-model-picker__catalog\.is-searching \.composer-model-picker__models \{ padding-top: 44px; \}/);
  assert.match(styles, /\.composer-model-picker__option-list \{ min-width: 0; min-height: 0; flex: 1; overflow: auto; padding: 7px;/);
  assert.match(styles, /\.composer-model-picker__option-list button \{/);
  assert.doesNotMatch(styles, /\.composer-model-picker__options button \{/);
});

test("the composer button and thread rows show a default model by name, and the menu marks it (default)", async () => {
  const picker = await readFile(new URL("../src/ComposerModelPicker.jsx", import.meta.url), "utf8");
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");

  assert.match(picker, /composer-model-picker__trigger[\s\S]*?<strong>\{selected \? compactModelLabel\(selected\.name \|\| selected\.label\) : "No model"\}<\/strong>/, "the button reads Fable 5.2 High");
  assert.match(picker, /<strong>Model<\/strong><span>\{selected \? compactModelLabel\(selected\.label\) : "None"\}/, "the menu's Model row keeps the full label, Fable 5.2 (default)");
  assert.match(app, /function codeThreadModelLabel[\s\S]*?return option\?\.name \|\| option\?\.label \|\| model;/);
});

test("favorite models normalize, toggle, reorder across disconnected entries, and resolve against connected groups", () => {
  const normalized = normalizeFavoriteModels([
    { providerId: " codex ", model: " gpt-5.6-sol " },
    { providerId: "codex", model: "gpt-5.6-sol" },
    { providerId: "", model: "missing-provider" },
    { providerId: "fireworks", model: "accounts/fireworks/models/glm-5p3-flash" },
  ]);
  assert.deepEqual(normalized, [
    { providerId: "codex", model: "gpt-5.6-sol" },
    { providerId: "fireworks", model: "accounts/fireworks/models/glm-5p3-flash" },
  ]);
  assert.equal(isFavoriteModel(normalized, "codex", "gpt-5.6-sol"), true);
  assert.equal(isFavoriteModel(normalized, "codex", "gpt-5.6-luna"), false);

  const added = toggleFavoriteModel(normalized, "codex", "gpt-5.6-luna");
  assert.equal(added.length, 3);
  const removed = toggleFavoriteModel(added, "codex", "gpt-5.6-sol");
  assert.deepEqual(removed, [
    { providerId: "fireworks", model: "accounts/fireworks/models/glm-5p3-flash" },
    { providerId: "codex", model: "gpt-5.6-luna" },
  ]);

  // Moving up skips an unavailable provider entry so visible order changes in one step.
  const withDisconnected = [
    { providerId: "codex", model: "gpt-5.6-sol" },
    { providerId: "offline", model: "ghost-1" },
    { providerId: "fireworks", model: "accounts/fireworks/models/glm-5p3-flash" },
  ];
  const resolved = resolveFavoriteModelItems(groups, withDisconnected);
  assert.deepEqual(resolved.map((item) => item.model.value), [
    "gpt-5.6-sol",
    "accounts/fireworks/models/glm-5p3-flash",
  ]);
  const visibleKeys = new Set(resolved.map((item) => `${item.providerId}/${item.model.value}`));
  const moved = moveFavoriteModel(withDisconnected, "fireworks", "accounts/fireworks/models/glm-5p3-flash", -1, visibleKeys);
  assert.deepEqual(resolveFavoriteModelItems(groups, moved).map((item) => item.model.value), [
    "accounts/fireworks/models/glm-5p3-flash",
    "gpt-5.6-sol",
  ]);
  assert.equal(FAVORITES_PROVIDER_ID, "__favorites__");
});

test("favorites tab, sharp star icon, right-click menu, and preference persistence are wired through desktop", async () => {
  const [app, modelSettings] = await Promise.all([
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/ModelSettings.jsx", import.meta.url), "utf8"),
  ]);
  assert.match(modelCatalog, /composer-model-picker__favorites-tab/);
  assert.match(modelCatalog, /aria-label="Favorites"/);
  assert.match(modelCatalog, /<ContextMenu/);
  assert.match(modelCatalog, /Remove from favorites/);
  assert.match(modelCatalog, /Add to favorites/);
  assert.match(modelCatalog, /allowInlineFavorite: false/);
  assert.match(styles, /\.composer-model-picker__providers \.composer-model-picker__favorites-tab svg \{ width: 16px; height: 16px; \}/);
  assert.match(styles, /\.composer-model-picker__option-list \{[^}]*gap: 3px;/);
  assert.match(app, /favoriteModels: normalizeFavoriteModels\(rest\.favoriteModels\)/);
  assert.match(app, /<ComposerModelPicker[\s\S]*?favoriteModels=\{preferences\.favoriteModels\}[\s\S]*?onToggleFavorite=\{toggleFavoriteModelPreference\}/);
  assert.match(modelSettings, /favoriteModels=\{favoriteModels\}[\s\S]*?onToggleFavorite=\{toggleFavorite\}[\s\S]*?modelMenuActions=\{modelMenuActions\}/);
});
