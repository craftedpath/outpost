import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { COMPLETION_SOUND_OPTIONS, normalizeCompletionSound } from "../src/completionSound.js";
import { playCompletionSound } from "../electron/completion-sound.mjs";

const [app, settings, styles, main, preload] = await Promise.all([
  readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
  readFile(new URL("../src/AppSettingsModal.jsx", import.meta.url), "utf8"),
  readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
  readFile(new URL("../electron/main.mjs", import.meta.url), "utf8"),
  readFile(new URL("../electron/preload.cjs", import.meta.url), "utf8"),
]);

test("application Settings is a Work/Code-style sidebar, not a modal", () => {
  assert.match(app, /import \{ AppSettingsNav, AppSettingsPane, [^}]*\} from "\.\/lazyPanels\.jsx"/);
  assert.match(app, /appSettingsOpen \? \(/);
  assert.match(app, /<AppSettingsNav section=\{appSettingsSection\} onSectionChange=\{changeAppSettingsSection\} onClose=\{closeAppSettings\}/);
  assert.match(settings, /Back to app/);
  assert.match(settings, /app-settings-nav__back/);
  assert.match(app, /<AppSettingsPane/);
  assert.match(app, /is-settings/);
  assert.match(app, /setAppSettingsOpen\(false\)/);
  assert.doesNotMatch(app, /<AppSettingsModal/);
  assert.doesNotMatch(settings, /<Popup/);
  assert.doesNotMatch(settings, /app-settings-popup/);
  assert.match(settings, /export function AppSettingsNav/);
  assert.match(settings, /export function AppSettingsPane/);
  assert.match(settings, /className=\{`sidebar-rail\$\{activeSection === id \? " is-open" : ""\}`\}/);
  assert.match(settings, /id: "agents"[\s\S]*id: "providers"[\s\S]*id: "models"[\s\S]*id: "permissions"[\s\S]*id: "browser"[\s\S]*id: "computer"[\s\S]*id: "code"[\s\S]*id: "notifications"[\s\S]*id: "usage"[\s\S]*id: "shortcuts"/);
  assert.doesNotMatch(settings, /id: "search"/, "search is built in, so it has no Settings page");
  assert.doesNotMatch(settings, /id: "plan"/, "Outpost has no Plan & Credits page");
  assert.match(settings, /SETTINGS_SECTION_ALIASES = \{ search: "models" \}/, "old links to Search open Models");
  assert.match(settings, /const sectionGroups = \[/);
  assert.match(settings, /id: "agent"[\s\S]*label: "Agent"[\s\S]*id: "models"[\s\S]*label: "Models"[\s\S]*id: "tools"[\s\S]*label: "Tools"[\s\S]*id: "app"[\s\S]*label: "App"/);
  assert.match(settings, /app-settings-nav__heading/);
  assert.doesNotMatch(settings, /app-settings-nav__brand/);
  assert.doesNotMatch(styles, /\.app-settings-nav__brand/);
  assert.match(app, /openAppSettings\(section = "agents"\)/);
  assert.match(settings, /aria-label="Close settings"/);
  assert.doesNotMatch(styles, /\.app-settings-popup/);
  assert.doesNotMatch(styles, /\.app-settings-nav \{[^}]*border-right/);
});

test("completion sound settings preview and play a selected macOS system sound", () => {
  assert.deepEqual(COMPLETION_SOUND_OPTIONS.map((option) => option.value), ["Glass", "Ping", "Pop", "Purr", "Tink"]);
  assert.equal(normalizeCompletionSound("not-a-system-sound"), "Glass");
  assert.match(settings, /title="Play sound on completion"/);
  assert.match(settings, /onPreferenceChange\("completionSound", value\)/);
  assert.match(settings, /playCompletionSound\?\.\(normalizeCompletionSound\(preferences\.completionSound\)\)/);
  assert.match(app, /playCompletionSound: false/);
  assert.match(app, /if \(preferencesRef\.current\.playCompletionSound[\s\S]*window\.outpost\?\.playCompletionSound/);
  assert.match(main, /outpost:play-completion-sound/);
  assert.match(preload, /playCompletionSound: \(sound\) => ipcRenderer\.invoke\("outpost:play-completion-sound", sound\)/);
  assert.match(settings, /<SettingRow title="Sound"[\s\S]*className="completion-sound-row"/);
  assert.match(styles, /\.completion-sound-row \.settings-control \{/);

  const calls = [];
  const child = { on() {}, unref() {} };
  assert.equal(playCompletionSound("Ping", {
    platform: "darwin",
    spawnProcess: (...args) => {
      calls.push(args);
      return child;
    },
  }), true);
  assert.equal(calls[0][0], "/usr/bin/afplay");
  assert.equal(calls[0][1][0], "/System/Library/Sounds/Ping.aiff");
  assert.equal(playCompletionSound("Ping", { platform: "linux", spawnProcess: () => assert.fail("must not launch on Linux") }), false);
});

test("Settings Browser Use is one row list with Chrome tab setup folded under its row", async () => {
  const browserUse = await readFile(new URL("../src/BrowserUseSettings.jsx", import.meta.url), "utf8");
  assert.match(settings, /activeSection === "browser" && \(\s*<BrowserUseSettings/);
  assert.match(settings, /onPreferenceChange\("browserSearchEngine", value\)/);
  assert.match(settings, /onOpenExtensions=\{\(\) => onSectionChange\("extensions"\)\}/);
  assert.match(browserUse, /Allow browser use[\s\S]*Search engine[\s\S]*Extensions[\s\S]*Chrome tabs/);
  assert.match(browserUse, /variant="plain"/, "the search engine sits in its row instead of a separate field block");
  assert.match(browserUse, /\{settingUpChrome \? <ChromeTabSetup \/> : null\}/, "Chrome setup steps stay hidden until Set up");
  assert.doesNotMatch(browserUse, /disabled=\{!browserReady\}/, "pairing works with browser use off, so the side panel can still chat");
  assert.doesNotMatch(browserUse, /cuaStatus|Native browser control|open (tab|tabs)|showBrowser/, "no retired Cua block, tab count, or browser launcher");
});

test("Settings Folders chooses whether Browser and Terminal persist per thread or folder", () => {
  assert.match(app, /codeSessionScope: "codebase"/);
  assert.match(app, /codeSessionScope: normalizeCodeSessionScope\(rest\.codeSessionScope\)/);
  assert.match(app, /codeProviderId: ""/);
  assert.match(app, /codeModel: ""/);
  assert.match(app, /function selectWorkDefaultModel\(providerId, model\)/);
  assert.match(app, /resolveCodeDefaultModel\(preferences, workDefaultModel, composerModelGroups\)/);
  assert.match(app, /migrateCodePaneScope\(panes, codebaseIds, currentScope, nextScope\)/);
  assert.match(app, /function paneThreadKey\(codebaseId, threadId = LIVE_THREAD_ID\)/);
  assert.match(settings, /activeSection === "code"/);
  assert.match(settings, /Keep Browser and Terminal with each thread, or leave one open for the whole folder/);
  assert.match(settings, /\{ id: "code", label: "Folders", icon: Code \}/);
  assert.match(settings, /onPreferenceChange\("codeSessionScope", value\)/);
  assert.match(settings, /options=\{labelOnly\(CODE_SESSION_SCOPE_OPTIONS\)\}/);
});

test("Settings Keyboard Shortcuts lists the real app shortcuts", () => {
  assert.match(settings, /id: "shortcuts", label: "Keyboard Shortcuts"/);
  assert.match(settings, /activeSection === "shortcuts"/);
  assert.doesNotMatch(settings, /On Windows and Linux, use Ctrl/);
  assert.match(settings, /const KEY_LABELS = isMac/);
  assert.match(settings, /mod: "Ctrl"/);
  assert.match(settings, /const shortcutGroups = \[/);
  assert.match(settings, /label: "Workspace"[\s\S]*label: "File"[\s\S]*label: "Composer"[\s\S]*label: "Folders"[\s\S]*label: "Annotation"[\s\S]*label: "Document"/);
  assert.match(settings, /className="shortcut-catalog"/);
  assert.match(settings, /className="shortcut-group"/);
  assert.doesNotMatch(settings, /Switch to Work|Switch to Code/, "there are no modes to switch between");
  assert.match(settings, /Command palette/);
  assert.match(settings, /Toggle browser/);
  assert.match(settings, /Toggle terminal/);
  assert.match(settings, /Commit and push/);
  assert.match(settings, /Annotate page element/);
  assert.match(settings, /Queue comment/);
  assert.match(settings, /New to-do/);
  assert.match(settings, /function ShortcutRow/);
  assert.match(settings, /placeholder="Search shortcuts"/);
  assert.match(settings, /alternateKeys: \[MOD, "\."\]/);
  assert.match(styles, /\.shortcut-search \{/);
  assert.match(styles, /\.shortcut-group__rows \{[^}]*var\(--surface-2\)/);
  assert.match(styles, /\.shortcut-catalog \{/);
  assert.match(settings, /<SettingsGroupHeading id=\{`shortcut-group-\$\{group\.id\}`\}>\{group\.label\}<\/SettingsGroupHeading>/);
  assert.match(styles, /\.shortcut-keys kbd \{/);
  assert.doesNotMatch(styles, /\.app-setting-row--shortcut/);
});

test("Settings Models sets Agent and Folder model defaults", async () => {
  const models = await readFile(new URL("../src/ModelSettings.jsx", import.meta.url), "utf8");
  assert.match(app, /codeProviderId: ""/);
  assert.match(app, /codeModel: ""/);
  assert.match(app, /function selectWorkDefaultModel\(providerId, model\)/);
  assert.match(app, /resolveCodeDefaultModel\(preferences, workDefaultModel, composerModelGroups\)/);
  assert.match(app, /resolveConversationRunModel\((bot|requestBot|conversation), modeDefault\)/);
  assert.match(app, /const runModel = conversationRunModel\(requestBot\);/, "runs resolve mode defaults through the shared helper");
  assert.match(settings, /\{activeSection === "models" && \(\s*<ModelSettings/);
  assert.match(models, /label="Agent model"/);
  assert.match(models, /const hasConnectedModels = modelGroups\.some\(\(group\) => group\.models\?\.length\);/);
  assert.match(models, /\{hasConnectedModels \? \(/, "a disconnected default provider must not hide the model pickers");
  assert.doesNotMatch(models, /aiConnection\.configured/);
  assert.match(models, /label="Folder model"/);
  assert.match(models, /New threads in a folder start on this/);
  assert.doesNotMatch(models, /Work and Code/, "Settings no longer names modes");
  assert.match(models, /onPreferenceChange\(\{ codeProviderId: providerId, codeModel: model \}\)/);
});

test("every Settings page uses the shared group heading", async () => {
  const [permissions, mobile, models] = await Promise.all([
    readFile(new URL("../src/PermissionsSettings.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/MobileSettings.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/ModelSettings.jsx", import.meta.url), "utf8"),
  ]);
  assert.match(models, /<SettingsGroup id="model-settings-new-threads" title="New threads">/, "Models uses SettingsGroup");
  assert.match(settings, /<SettingsGroupHeading id=\{`ai-provider-section-\$\{providerSection\.id\}`\}>\{providerSection\.label\}<\/SettingsGroupHeading>/, "Providers");
  assert.match(settings, /<SettingsGroupHeading>Top models<\/SettingsGroupHeading>/, "Usage");
  assert.match(mobile, /<SettingsGroup id="mobile-phones" title="Paired phones"/);
  assert.doesNotMatch(permissions, /<SectionHeading/);
  assert.doesNotMatch(styles, /\.(ai-provider-section__title|shortcut-group__title|mobile-devices__title|usage-panel__subheading) \{/, "no page keeps its own group heading style");
});

test("Settings Models is one list under quiet New threads, Usage limits, and Composer labels", async () => {
  const models = await readFile(new URL("../src/ModelSettings.jsx", import.meta.url), "utf8");
  assert.match(models, /title="New threads"[\s\S]*title="Usage limits"[\s\S]*title="Composer"/);
  assert.match(models, /variant="select"/, "model pickers open the composer's model menu");
  assert.match(models, /clearLabel="Same as Agent model"[\s\S]*onClear=\{\(\) => onPreferenceChange\(\{ codeProviderId: "", codeModel: "" \}\)\}/, "the folder model can go back to following the Agent model");
  assert.match(models, /removeLabel=[\s\S]*onRemove=/, "each fallback has a hover X");
  assert.match(models, /<Button variant="secondary" size="sm"/, "Add fallback is a secondary button");
  assert.match(styles, /\.settings-group-heading h2 \{[^}]*text-transform: uppercase/);
  assert.doesNotMatch(styles.match(/\.settings-group-heading \{[^}]*\}/)[0], /border/, "Settings group headings have no divider line");
  assert.match(styles, /\.app-settings-content \.app-setting-row \{[^}]*border-bottom: 0/);
  assert.match(styles, /\.settings-model-search--select\.has-remove:is\(:hover, :focus-within\) \.settings-model-search__remove \{ opacity: 1; \}/);
});

test("Settings Models sets the default effort that chats without their own effort run on", async () => {
  const models = await readFile(new URL("../src/ModelSettings.jsx", import.meta.url), "utf8");
  assert.match(app, /reasoningEffort: "medium"/);
  assert.match(app, /reasoningEffort: requestBot\.reasoningEffort \|\| preferences\.reasoningEffort/);
  assert.match(models, /import \{ MODEL_EFFORTS \} from "\.\/ComposerModelPicker"/);
  assert.match(models, /label="Default effort"[\s\S]*value=\{preferences\.reasoningEffort \|\| "medium"\}[\s\S]*options=\{EFFORT_OPTIONS\}/);
  assert.match(models, /onPreferenceChange\("reasoningEffort", value\)/);
});

test("shortcut search matches titles, details, group names, and key names", async () => {
  const { filterShortcutGroups } = await import("../src/shortcutSearch.js");
  const groups = [
    { id: "code", label: "Code", shortcuts: [{ title: "Toggle terminal", keys: ["mod", "T"] }, { title: "Save open file", keys: ["mod", "S"] }] },
    { id: "composer", label: "Composer", shortcuts: [{ title: "New line", detail: "Without sending", keys: ["shift", "enter"] }] },
  ];
  const names = { mod: "Command", shift: "Shift", enter: "Enter" };
  assert.deepEqual(filterShortcutGroups(groups, "", names), groups);
  assert.deepEqual(filterShortcutGroups(groups, "terminal", names).map((group) => group.shortcuts.length), [1]);
  assert.equal(filterShortcutGroups(groups, "composer", names)[0].shortcuts.length, 1);
  assert.equal(filterShortcutGroups(groups, "sending", names)[0].id, "composer");
  assert.equal(filterShortcutGroups(groups, "shift", names)[0].id, "composer");
  assert.deepEqual(filterShortcutGroups(groups, "zzz", names), []);
});

test("Settings Permissions edits the approval mode and standing tool rules", async () => {
  const permissions = await readFile(new URL("../src/PermissionsSettings.jsx", import.meta.url), "utf8");
  assert.match(settings, /id: "permissions", label: "Permissions", icon: ShieldCheck/);
  assert.match(settings, /<PermissionsSettings preferences=\{preferences\} onPreferenceChange=\{onPreferenceChange\} mcpServers=\{mcpServers\}/);
  assert.match(app, /mcpServers=\{teammateMcpCatalog\}/);
  assert.match(app, /toolRules: normalizeToolRules\(rest\.toolRules\)/);
  assert.match(app, /toolRules: preferences\.toolRules,/);
  assert.match(permissions, /onPreferenceChange\("toolMode", normalizeToolMode\(value\)\)/);
  assert.match(permissions, /onPreferenceChange\("toolRules", next\)/);
  assert.match(permissions, /permissionActions\(\{ sandbox \}\)/);
  assert.match(permissions, /POLICY_FLOORS\.map/);
  assert.match(permissions, /modeDecisions\(PROFILE_FOLDER, action\.effect\)\[mode\]/);
  assert.doesNotMatch(permissions, /tool-rule-profile-tabs|PROFILE_WORK|PROFILE_CODE/, "one Actions list, with no Work and Code tabs");
  assert.doesNotMatch(permissions, /<select/);
  assert.match(styles, /\.tool-rule-list \{[^}]*var\(--surface-2\)/);
});

test("a signed-out Antigravity row shows a Sign in button instead of a status", () => {
  const antigravity = settings.slice(settings.indexOf("function AntigravityAccount"), settings.indexOf("function cliUpdateLine"));
  assert.match(antigravity, /: install \? "Install and sign in" : "Sign in"/);
  assert.match(antigravity, /if \(canConnect && !status\.signedIn && !pending\)/);
  assert.match(antigravity, /<form className="ai-provider-account__head ai-provider-account__head--static" onSubmit=\{connect\}>/);
  assert.doesNotMatch(antigravity, /Not signed in/);
});

test("the Automatic image provider has no description line", async () => {
  const models = await readFile(new URL("../src/ModelSettings.jsx", import.meta.url), "utf8");
  assert.match(models, /provider\.value === "auto" \? \{\}/);
  assert.doesNotMatch(models, /Prefer the chat provider/);
});
