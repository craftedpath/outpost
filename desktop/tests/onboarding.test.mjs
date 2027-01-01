import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  SETUP_HANDOFF_MS,
  SETUP_STEPS,
  accountKey,
  applySetupNotifications,
  completeSetup,
  currentSetupSnapshot,
  emptySetupAnswers,
  firstName,
  TERMS_VERSION,
  agreeToTerms,
  hasCompletedSetup,
  needsTermsAgreement,
  adjacentSetupStep,
  isSetupStepVisible,
  setupArrowIntent,
  setupEnterIntent,
  normalizeSetupAnswers,
  setupHandoffIntent,
  setupDepth,
  setupDirection,
  setupNotificationsOn,
  setupRecap,
  setupStepFromSearch,
  skipSetupStep,
} from "../src/onboarding.js";

test("setup answers snapshot live settings and discard unknown values", () => {
  assert.deepEqual(normalizeSetupAnswers({}), emptySetupAnswers());
  assert.deepEqual(normalizeSetupAnswers({
    workspace_name: "North Desk",
    role: "founder",
    provider: "fireworks",
    model: "  Kimi K2.6  ",
    computer: true,
    search: "parallel",
    notify_completed: false,
    notify_needs_input: true,
    notify_routines: true,
  }), {
    provider: "fireworks",
    model: "Kimi K2.6",
    browser: true,
    desktop: false,
    notify_completed: false,
    notify_needs_input: true,
    notify_routines: true,
  });
  assert.equal(normalizeSetupAnswers({ provider: "starship" }).provider, "");
  assert.equal(normalizeSetupAnswers({ provider: "antigravity" }).provider, "google");
  assert.equal(normalizeSetupAnswers({ provider: "cursor" }).provider, "openai-codex");
  assert.equal(normalizeSetupAnswers({ provider: "codex" }).provider, "openai-codex");
});

test("setup greeting and recap use current settings", () => {
  assert.equal(firstName("Ada Lovelace"), "Ada");
  assert.equal(firstName("  "), "there");
  assert.equal(firstName("", "ada.lovelace@example.com"), "ada");
  assert.deepEqual(setupRecap({
    provider: "fireworks",
    model: "Kimi K2.6",
    computer: true,
    search: "parallel",
    notify_completed: false,
    notify_needs_input: false,
  }), ["Kimi K2.6", "Browser Use"], "search is built in, so it is no longer a setup answer");
  assert.deepEqual(setupRecap({ model: "Kimi K2.6", notify_completed: false, notify_needs_input: true }), ["Kimi K2.6", "Alerts"], "alerts the person turned on show in the recap");
  assert.deepEqual(setupRecap({ notify_completed: false, notify_needs_input: false, notify_routines: false }), [], "nothing connected and alerts off leaves the recap empty");
  assert.deepEqual(currentSetupSnapshot({
    aiConnection: { providerId: "codex", modelLabel: "GPT-5.6 Sol", search: { provider: "fireworks" } },
    computerConnection: { configured: false },
    preferences: { notifyCompleted: true, notifyNeedsInput: true, notifyRoutines: false },
  }), {
    provider: "openai-codex",
    model: "GPT-5.6 Sol",
    browser: false,
    desktop: false,
    notify_completed: true,
    notify_needs_input: true,
    notify_routines: false,
  });
});

test("setup completion is local and keyed to the Outpost account", () => {
  const account = { id: "user-1", name: "Ada Lovelace" };
  const other = { id: "user-2", name: "Grace Hopper" };
  const setup = completeSetup(account, { provider: "codex", model: "GPT-5.6 Sol" }, new Date("2026-08-26T12:00:00.000Z"));

  assert.equal(accountKey(account), "user-1");
  assert.equal(setup.completedAt, "2026-08-26T12:00:00.000Z");
  assert.equal(setup.accountId, "user-1");
  assert.equal(setup.answers.provider, "openai-codex");
  assert.equal(setup.answers.model, "GPT-5.6 Sol");
  assert.equal(hasCompletedSetup(setup, account), true);
  assert.equal(hasCompletedSetup(setup, other), false);
  assert.equal(hasCompletedSetup(null, account), false);
  assert.equal(hasCompletedSetup({ completedAt: "2026-08-26T12:00:00.000Z" }, account), true);
});

test("people who set up before the current terms are asked once", () => {
  const before = { completedAt: "2026-08-26T12:00:00.000Z", accountId: "", answers: { model: "GPT-6 Sol" } };
  assert.equal(needsTermsAgreement(before), true);
  const agreed = agreeToTerms(before, new Date("2027-01-02T09:00:00.000Z"));
  assert.deepEqual(agreed, { ...before, terms: { version: TERMS_VERSION, agreedAt: "2027-01-02T09:00:00.000Z" } });
  assert.equal(needsTermsAgreement(agreed), false);
  assert.equal(needsTermsAgreement({ ...before, terms: { version: "2026-01-01" } }), true, "newer terms ask again");
  assert.equal(needsTermsAgreement({ ...before, terms: { version: "2999-01-01" } }), false, "an older app does not ask again");
  assert.equal(needsTermsAgreement(completeSetup(null, {})), false, "setup already asked");
  assert.equal(needsTermsAgreement(null), false, "setup will ask");
});

test("the terms version is no newer than the published terms", async () => {
  const legal = await readFile(new URL("../../site/src/components/legal.tsx", import.meta.url), "utf8");
  const effective = legal.match(/title: 'Terms of use',\s*effectiveDate: '([^']+)'/)?.[1];
  assert.ok(effective);
  assert.ok(new Date(`${effective} UTC`) >= new Date(`${TERMS_VERSION}T00:00:00Z`));
});

test("setup can open a named settings step", () => {
  assert.equal(setupStepFromSearch("?step=models"), "models");
  assert.equal(setupStepFromSearch("step=ready"), "ready");
  assert.equal(setupStepFromSearch("?step=role"), "welcome");
  assert.deepEqual(SETUP_STEPS.map((step) => step.id), [
    "welcome",
    "access",
    "models",
    "connect",
    "agent",
    "browser",
    "desktop",
    "permissions",
    "notifications",
    "ready",
  ]);
  assert.equal(setupStepFromSearch("?step=search"), "welcome", "the retired Search step opens setup from the start");
  assert.equal(setupStepFromSearch("?step=notifications"), "notifications");
  assert.equal(setupStepFromSearch("?step=notify_completed"), "notifications");
});

test("setup arrow keys only move among choices", () => {
  assert.deepEqual(setupArrowIntent("ArrowRight"), { type: "ignore" });
  assert.deepEqual(setupArrowIntent("ArrowLeft"), { type: "ignore" });
  assert.deepEqual(setupArrowIntent("ArrowDown"), { type: "ignore" });
  assert.deepEqual(setupArrowIntent("ArrowUp"), { type: "ignore" });
  assert.deepEqual(setupArrowIntent("ArrowRight", { choiceIndex: 0, choiceCount: 3 }), { type: "focus", index: 1 });
  assert.deepEqual(setupArrowIntent("ArrowLeft", { choiceIndex: 0, choiceCount: 3 }), { type: "focus", index: 2 });
  assert.deepEqual(setupArrowIntent("ArrowDown", { choiceIndex: 2, choiceCount: 3 }), { type: "focus", index: 0 });
  assert.deepEqual(setupArrowIntent("ArrowUp", { choiceIndex: 2, choiceCount: 3 }), { type: "focus", index: 1 });
  assert.equal(setupArrowIntent("Enter"), null);
});

test("setup shows one follow-up at a time and skips finished provider work", () => {
  const connectedCodex = {
    aiProviderDraft: "openai-codex",
    aiConnection: { configured: true, providerId: "openai-codex", models: [{ value: "gpt-5.6-sol", label: "GPT-5.6 Sol" }] },
  };

  assert.equal(isSetupStepVisible("connect", connectedCodex), false);
  assert.equal(isSetupStepVisible("agent", connectedCodex), true);
  assert.equal(adjacentSetupStep("models", 1, connectedCodex), "agent");
  assert.equal(adjacentSetupStep("connect", 1, connectedCodex), "agent");
  // Without a desktop bridge there is no Computer Use question.
  for (const step of ["search", "search_key"]) assert.equal(isSetupStepVisible(step, connectedCodex), false);
  assert.equal(adjacentSetupStep("browser", 1, connectedCodex), "notifications");
  const connectedOpenRouter = { ...connectedCodex, aiProviderDraft: "openrouter", aiConnection: { ...connectedCodex.aiConnection, providerId: "openrouter" } };
  assert.equal(adjacentSetupStep("notifications", -1, connectedOpenRouter), "browser");
  assert.equal(adjacentSetupStep("notifications", 1, connectedCodex), "ready");
});

test("Computer Use is independent of browsing and permission setup requires an opt-in", () => {
  const mac = { desktopAvailable: true };
  assert.equal(adjacentSetupStep("browser", 1, mac), "desktop");
  assert.equal(skipSetupStep("browser", mac), "desktop");
  assert.equal(skipSetupStep("desktop", mac), "notifications");
  assert.equal(adjacentSetupStep("desktop", 1, mac), "notifications");
  assert.equal(adjacentSetupStep("desktop", 1, { ...mac, needsPermissions: true }), "permissions");
  const setup = currentSetupSnapshot({ desktopEnabled: true, preferences: { notifyCompleted: false, notifyNeedsInput: false } });
  assert.deepEqual(setupRecap(completeSetup(null, setup).answers), ["Computer Use"]);
  assert.equal(setup.browser, false);
});

test("skipping AI setup bypasses every provider follow-up", () => {
  for (const step of ["access", "models", "connect", "agent"]) {
    assert.equal(skipSetupStep(step), "browser");
  }
  assert.equal(skipSetupStep("browser"), "notifications");
  assert.equal(skipSetupStep("notifications"), "ready");
});

test("the recap omits disconnected defaults and keeps a connected Claude Code plan", () => {
  const preferences = { notifyCompleted: false, notifyNeedsInput: false };
  const skipped = currentSetupSnapshot({
    aiConnection: { configured: false, providerId: "openai-codex", model: "default" },
    preferences,
  });
  assert.deepEqual(setupRecap(skipped), []);
  assert.equal(skipped.provider, "");
  const connected = currentSetupSnapshot({
    aiConnection: { configured: true, providerId: "claude-code", modelLabel: "Claude Code" },
    preferences,
  });
  assert.equal(completeSetup(null, connected).answers.provider, "claude-code");
  assert.deepEqual(setupRecap(connected), ["Claude Code"]);
});

test("setup asks for notifications once", () => {
  assert.deepEqual(applySetupNotifications(true), {
    notifyCompleted: true,
    notifyNeedsInput: true,
    notifyRoutines: false,
  });
  assert.deepEqual(applySetupNotifications(false), {
    notifyCompleted: false,
    notifyNeedsInput: false,
    notifyRoutines: false,
  });
  assert.equal(setupNotificationsOn({ notifyCompleted: true, notifyNeedsInput: false, notifyRoutines: false }), true);
  assert.equal(setupNotificationsOn({ notifyCompleted: false, notifyNeedsInput: false, notifyRoutines: false }), false);
});

test("setup finish flies through the galaxy unless motion is reduced", () => {
  assert.deepEqual(setupHandoffIntent(), { type: "depart", duration: SETUP_HANDOFF_MS });
  assert.equal(SETUP_HANDOFF_MS, 1180);
  assert.deepEqual(setupHandoffIntent({ reducedMotion: true }), { type: "complete" });
});

test("setup Enter verifies a form instead of skipping it", () => {
  assert.deepEqual(setupEnterIntent("connect", { formCanSubmit: true }), { type: "submit" });
  assert.deepEqual(setupEnterIntent("connect", { formCanSubmit: true, editingText: true }), { type: "submit" });
  assert.deepEqual(setupEnterIntent("connect", { formCanSubmit: true, onContinue: true }), { type: "advance" });
  assert.deepEqual(setupEnterIntent("connect", { editingText: true }), { type: "ignore" });
  assert.deepEqual(setupEnterIntent("welcome"), { type: "advance" });
  assert.deepEqual(setupEnterIntent("browser"), { type: "advance" });
  assert.deepEqual(setupEnterIntent("browser", { formCanSubmit: true }), { type: "advance" });
  assert.deepEqual(setupEnterIntent("notifications"), { type: "advance" });
});

test("the Browser Use setup step is yes or no", async () => {
  const setup = await readFile(new URL("../src/OutpostSetup.jsx", import.meta.url), "utf8");
  const browserStep = setup.slice(setup.indexOf('{step === "browser"'), setup.indexOf('{step === "desktop"'));
  assert.match(browserStep, /ChoiceList options=\{YES_NO\}/);
  assert.match(browserStep, /choose\("browser"/);
  assert.match(browserStep, /isolated browser/);
  assert.doesNotMatch(browserStep, /BrowserUseSetup|SetupAction|curl|cua-driver|Cua Driver|This Mac|Accessibility|Screen Recording/);
});

test("signed-in users see desktop app settings setup before the app shell", async () => {
  const [app, setup, styles, galaxy] = await Promise.all([
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/OutpostSetup.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
    readFile(new URL("../src/SetupGalaxy.jsx", import.meta.url), "utf8"),
  ]);

  assert.doesNotMatch(app, /SETUP_PREVIEW_FIXTURE|\/__qa\/setup/, "the setup walkthrough is previewed on fake settings at /__qa/onboarding");
  assert.match(app, /!isQaFixtureRoute\(\) && !hasCompletedSetup\(preferences\.setup, null\)/);
  assert.match(app, /<OutpostSetup/);
  assert.match(app, /setup: completeSetup\(outpostAccount\.account, answers\)/);
  assert.match(app, /onAiConnect=\{connectAiProvider\}/);
  assert.match(app, /onComputerConnect=\{saveComputerConnection\}/);
  assert.doesNotMatch(app, /onSearchConnect|connectSearchProvider|searchApiKey/, "search is built in, so setup and Settings have no search key");
  assert.match(app, /onPreferenceChange=\{updatePreference\}/);
  assert.match(app, /key && typeof key === "object"/);
  assert.match(setup, /applySetupNotifications/);
  assert.doesNotMatch(setup, /searchOffered|search_key|SEARCH_PROVIDERS/);
  assert.match(setup, /import \{ DomeMark \} from "\.\/DomeMark\.jsx";/);
  assert.match(setup, /<SetupGalaxy/);
  assert.match(galaxy, /layer\.style\.transform = galaxyLayerTransform/);
  assert.doesNotMatch(galaxy, /useState|setOffset/);
  assert.match(galaxy, /outpost-setup-galaxy__light/);
  assert.doesNotMatch(galaxy, /feGaussianBlur|<filter/, "SVG blur filters draw hard-edged discs in WebKit; the glow is CSS gradients");
  assert.match(styles, /\.outpost-setup-galaxy__light\s*\{[^}]*radial-gradient/);
  assert.doesNotMatch(galaxy, /hue-warm|#403a3b/);
  assert.match(setup, /Skip setup/);
  const header = setup.slice(setup.indexOf("outpost-setup__header"), setup.indexOf("outpost-setup__stage"));
  const footer = setup.slice(setup.indexOf("outpost-setup__footer"), setup.indexOf("</footer>"));
  assert.doesNotMatch(header, /outpost-setup__skip/);
  assert.match(header, /outpost-setup__brand/);
  assert.match(styles, /\.outpost-setup__header \{ justify-content: flex-end; \}/);
  assert.match(footer, /outpost-setup__skip[\s\S]*outpost-setup__continue/);
  assert.match(setup, /Enter Outpost/);
  assert.doesNotMatch(setup, /Open Today|Today is waiting/);
  assert.match(setup, /onDepart/);
  assert.match(setup, /is-departing/);
  assert.match(app, /setupDeparting/);
  assert.match(app, /is-arriving/);
  assert.match(styles, /outpost-setup-depart/);
  assert.match(styles, /outpost-shell-arrive/);
  assert.match(setup, /How will you connect AI\?/);
  assert.doesNotMatch(setup, /pay for AI/);
  assert.match(setup, /<ChoiceList options=\{ACCESS_SECTIONS\}/, "setup asks how someone pays first");
  assert.match(setup, /<ChoiceList options=\{access\.options\}/, "then shows only that group's providers");
  assert.match(setup, /Add your \$\{draftProvider\.label\} key\./);
  assert.doesNotMatch(setup, /Google Antigravity/);
  assert.doesNotMatch(setup, /Choose Codex, Cursor/);
  assert.match(setup, /Which model should Outpost start with\?/);
  assert.match(setup, /Use a browser\?/);
  assert.match(setup, /Outpost can open pages in its own isolated browser/);
  const browserStep = setup.slice(setup.indexOf('{step === "browser"'), setup.indexOf('{step === "desktop"'));
  assert.doesNotMatch(browserStep, /Connect Orgo|Cua Driver|API key|Computer ID|sk_live_|This Mac/);
  assert.doesNotMatch(setup, /Should the shared computer pause after each turn\?/);
  assert.doesNotMatch(setup, /Turn on web search\?|Have a Parallel API key\?/);
  assert.doesNotMatch(setup, /Fireworks AI and OpenRouter need a search provider/);
  assert.doesNotMatch(setup, /Search on Fireworks runs\?/);
  assert.match(setup, /Want a heads-up\?/);
  assert.doesNotMatch(setup, /Ping when work finishes\?/);
  assert.doesNotMatch(setup, /notify_needs_input/);
  assert.doesNotMatch(setup, /notify_routines/);
  const modelsBlock = setup.slice(setup.indexOf('{step === "models"'), setup.indexOf('{step === "connect"'));
  assert.match(modelsBlock, /ChoiceList/);
  assert.doesNotMatch(modelsBlock, /CustomSelect/);
  assert.doesNotMatch(modelsBlock, /outpost-setup__form/);
  assert.match(setup, /function SetupAction/);
  assert.match(setup, /variant="outline" className=\{`outpost-setup__action/);
  assert.match(setup, /<ArrowRight/);
  assert.match(setup, /setupArrowIntent/);
  assert.match(setup, /setupEnterIntent/);
  assert.match(setup, /submitAndAdvance/);
  assert.match(app, /return status;/);
  assert.equal((setup.match(/<SetupAction/g) || []).length, 4, "connect, computer retry and Claude Code use and check");
  assert.doesNotMatch(setup, /workspace name/i);
  assert.doesNotMatch(setup, /desk size/i);
  assert.doesNotMatch(setup, /registration/i);
  assert.doesNotMatch(setup, /outpost-setup__orbit/);
  assert.doesNotMatch(setup, /outpost-setup__eyebrow/);
  assert.doesNotMatch(setup, /OrbitOS/);
  assert.doesNotMatch(styles, /\.outpost-setup__orbit/);
  assert.doesNotMatch(styles, /\.outpost-setup__eyebrow/);
  assert.match(styles, /\.outpost-setup\s*\{/);
  assert.match(styles, /\.outpost-setup-galaxy\s*\{/);
  assert.match(styles, /--outpost-setup-wash: var\(--surface-1\)/);
  assert.match(styles, /\.ow-button\.ow-button--outline/);
  assert.match(styles, /\.outpost-setup__choice:focus-visible/);
  assert.match(styles, /\.outpost-setup__continue:focus-visible/);
  assert.match(styles, /\.custom-select__trigger:focus-visible \{ outline: none; \}/);
  assert.match(styles, /font-size: clamp\(var\(--text-hero\)/);
});

test("settings provider forms align API key inputs and action buttons", async () => {
  const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  const inputHeight = styles.match(/\.ow-input--short, \.ow-input--search \{ min-height: (\d+)px;/)?.[1];
  const buttonHeight = styles.match(/\.ai-provider-form > \.ow-button \{ min-height: (\d+)px;/)?.[1];

  assert.ok(inputHeight, "the shared short input height is defined");
  assert.equal(buttonHeight, inputHeight);
  assert.match(styles, /\.ai-provider-form \.ow-field \{ margin-bottom: 0; \}/);
});

test("Providers is its own settings section and Models only chooses models", async () => {
  const [app, settings, modelSettings, modelSearch, styles, electron, devServer] = await Promise.all([
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/AppSettingsModal.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/ModelSettings.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/SettingsModelSearch.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
    readFile(new URL("../electron/main.mjs", import.meta.url), "utf8"),
    readFile(new URL("../scripts/orgo-dev-plugin.mjs", import.meta.url), "utf8"),
  ]);

  assert.match(settings, /\{ id: "providers", label: "Providers"/);
  assert.match(settings, /activeSection === "providers"/);
  assert.match(settings, /<h1>Providers<\/h1>/);
  assert.match(settings, /PROVIDER_SECTIONS\.map\(\(providerSection\) =>/);
  const providerSections = await readFile(new URL("../src/providerSections.js", import.meta.url), "utf8");
  assert.match(providerSections, /label: "Subscriptions"[\s\S]*label: "API keys"[\s\S]*label: "Model hosts"/);
  assert.match(providerSections, /new Set\(\["fireworks", "openrouter"\]\)/);
  assert.match(providerSections, /provider\?\.requiresConnection\) return "subscriptions";/);
  assert.match(settings, /providerSection\.id === "subscriptions" && <ClaudeCodeAccount/);
  assert.match(settings, /AI_PROVIDERS\.filter\(\(provider\) => provider\.value !== "orbit" && providerSectionId\(provider\) === providerSection\.id\)/);
  assert.match(settings, /function ProviderAccordion\(/);
  assert.match(settings, /className="ai-provider-account__head" aria-expanded=\{expanded\} aria-controls=\{bodyId\} onClick=\{onToggle\}/);
  assert.match(settings, /const expanded = open \|\| forceOpen;/);
  assert.match(settings, /forceOpen=\{actionPending \|\| showError\}/);
  assert.equal(settings.match(/<ProviderAccordion\n/g)?.length, 2, "API providers and Claude Code both use the accordion");
  assert.match(settings, /autoFocus=\{!isConnected\}/);
  assert.match(settings, /\{isConnected && \(signingOut \? <small role="status">Disconnecting…<\/small> : disconnectButton\)\}/);
  assert.match(settings, /To disconnect, run \$\{CLAUDE_CODE_LOGOUT_COMMAND\} in Terminal/);
  assert.match(settings, /CLAUDE_CODE_LOGOUT_COMMAND = "claude auth logout"/);
  assert.match(styles, /\.ai-provider-account\.is-open \.ai-provider-account__caret \{ transform: rotate\(180deg\); \}/);
  assert.match(settings, /<SettingsGroupHeading id=\{`ai-provider-section-\$\{providerSection\.id\}`\}>\{providerSection\.label\}<\/SettingsGroupHeading>/);
  assert.doesNotMatch(settings, /providerSection\.detail|ai-provider-section__head/);
  assert.match(settings, /"In use"[\s\S]*"Connected"[\s\S]*"Not connected"/);
  assert.match(settings, /AiProviderAccount/);
  assert.match(settings, /providerId: provider\.value/);
  assert.match(settings, /apiKey,/);
  assert.doesNotMatch(settings, /Set default|ai-provider-row|onAiSetDefault|is-expanded|Manage|ai-provider-row__disclosure|OrbitPlanAccount/);
  assert.match(settings, /<ModelSettings[\s\S]*modelGroups=\{modelGroups\}[\s\S]*onOpenProviders=\{\(\) => onSectionChange\("providers"\)\}/);
  assert.match(modelSettings, /<SettingsModelSearch[\s\S]*label="Agent model"[\s\S]*onChange=\{onAgentModelChange\}/);
  assert.match(modelSettings, /<SettingsModelSearch[\s\S]*label="Folder model"[\s\S]*onPreferenceChange\(\{ codeProviderId: providerId, codeModel: model \}\)/);
  assert.doesNotMatch(modelSettings, /Model selection|model-selection-heading/);
  assert.doesNotMatch(settings, /Computer agent|handoffModelGroups/);
  assert.doesNotMatch(settings, /Model selection|model-selection-heading/);
  assert.doesNotMatch(settings, /providers-heading/);
  assert.doesNotMatch(settings, /Fireworks WebSearch|Connect Fireworks in Providers first/);
  assert.doesNotMatch(settings, /activeSection === "search"|Parallel API key|Parallel search attaches/, "search is built in, so Settings has no Search page");
  assert.doesNotMatch(settings, /Used on Fireworks and OpenRouter runs, including Code/);
  assert.doesNotMatch(settings, /Codex and Cursor use built-in search/);
  assert.match(settings, /Connect Fireworks in Providers to load serverless usage/);
  assert.match(modelSearch, /role="combobox"/);
  assert.match(modelSearch, /filterComposerModelGroups\(groups, query\)/);
  assert.match(modelSearch, /visibleGroups\.map\(\(group\) =>/);
  assert.match(modelSearch, /"Search models"/);
  assert.match(modelSearch, /event\.key === "Escape"[\s\S]*event\.stopPropagation\(\)/);
  assert.doesNotMatch(modelSearch, /custom-select__trigger/);
  assert.match(app, /async function selectAiModel\(providerOrModel, selectedModel\)/);
  assert.match(app, /selectAiModel\(\{ providerId, model \}\)/);
  assert.match(app, /options\.providerId \|\| aiProviderDraft/);
  assert.match(app, /options\.apiKey \?\? aiApiKey/);
  assert.match(app, /appSettingsSection !== "models" && appSettingsSection !== "providers"/);
  assert.match(settings, /<Button variant="text" type="submit" disabled=\{aiConfigState\.saving\}>Reconnect<\/Button>/);
  assert.match(settings, /async function disconnect\(\) \{\n    const result = await onSignOut\(provider\.value\);/);
  assert.match(settings, /onClick=\{disconnect\}[^>]*>Disconnect<\/Button>/);
  assert.doesNotMatch(settings, />Sign out<\/Button>/);
  assert.doesNotMatch(settings, /Sign in again/);
  assert.doesNotMatch(app, /setDefaultAiProvider|onAiSetDefault/);
  assert.match(app, /makeDefault = options\.makeDefault !== false/);
  assert.match(electron, /makeDefault: request\?\.makeDefault !== false/);
  assert.match(devServer, /makeDefault: body\.makeDefault !== false/);
  assert.doesNotMatch(styles, /\.ai-provider-account:not\(:last-child\) \{ border-bottom/, "provider accounts have no dividers between them, like every Settings row");
  assert.match(styles, /\.ai-model-settings__selection \{ display: grid; gap: 18px; \}/);
  assert.doesNotMatch(styles, /\.ai-provider-row__disclosure|\.ai-model-settings__providers \{ display: grid; gap: 10px; \}/);
  assert.match(styles, /\.ai-provider-connection \{ min-height: 36px; display: grid;/);
  assert.match(styles, /\.settings-model-search__input \{[\s\S]*background: var\(--surface-input\)/);
});

test("Models uses bundled vendor SVG marks for every provider", async () => {
  const [settings, icons, codex, fireworks, openrouter, meta, anthropic, claude] = await Promise.all([
    readFile(new URL("../src/AppSettingsModal.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/providerIcons.js", import.meta.url), "utf8"),
    readFile(new URL("../src/assets/providers/codex.svg", import.meta.url), "utf8"),
    readFile(new URL("../src/assets/providers/fireworks.svg", import.meta.url), "utf8"),
    readFile(new URL("../src/assets/providers/openrouter.svg", import.meta.url), "utf8"),
    readFile(new URL("../src/assets/providers/meta.svg", import.meta.url), "utf8"),
    readFile(new URL("../src/assets/providers/anthropic.svg", import.meta.url), "utf8"),
    readFile(new URL("../src/assets/providers/claude.svg", import.meta.url), "utf8"),
  ]);

  assert.match(settings, /<ProviderIcon providerId=\{id\} fallback=\{<Cpu size=\{18\} \/>\} \/>/, "every provider row draws its icon from the shared component");
  const providerIcon = await readFile(new URL("../src/ProviderIcon.jsx", import.meta.url), "utf8");
  assert.doesNotMatch(providerIcon, /OrbitGlyph|ORBIT_PLAN_PROVIDER_ID/, "Outpost has no hosted model provider to draw");
  assert.doesNotMatch(icons, /orbit/);
  assert.match(providerIcon, /PROVIDER_ICONS\[providerId\]/);
  assert.doesNotMatch(settings, /TerminalWindow/);
  assert.match(icons, /"openai-codex"/);
  assert.match(icons, /^  anthropic,$/m);
  assert.match(icons, /"claude-code": claude/);
  assert.match(icons, /google/);
  assert.match(icons, /"meta-ai"/);
  assert.match(icons, /fireworks/);
  assert.match(icons, /openrouter/);
  for (const svg of [codex, fireworks, openrouter, meta, anthropic, claude]) {
    assert.match(svg, /<svg/);
    assert.doesNotMatch(svg, /data:image/);
  }
  assert.match(codex, /viewBox="0 0 721 721"/);
  assert.match(fireworks, /fill="#6720FF"/);
  assert.match(openrouter, /class="st-glyph"/);
  assert.match(meta, /fill="#0081FB"/);
});

test("setup knows which way it is moving and how deep into the galaxy it is", () => {
  assert.equal(setupDirection("models", "connect"), 1);
  assert.equal(setupDirection("notifications", "browser"), -1);
  assert.equal(setupDirection("welcome", "ready"), 1);
  assert.equal(setupDepth("welcome"), 0);
  assert.equal(setupDepth("ready"), 1);
  assert.ok(setupDepth("browser") > setupDepth("models"));
});

test("setup confirms choices and connections before moving on", async () => {
  const [setup, styles] = await Promise.all([
    readFile(new URL("../src/OutpostSetup.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
  ]);
  assert.match(setup, /SETUP_CHOICE_CONFIRM_MS/);
  assert.match(setup, /setConnected\(true\)[\s\S]*SETUP_CONNECTED_MS/);
  assert.match(setup, /isConfirmed \? <Check/);
  assert.doesNotMatch(setup + styles, /SetupProgress|Setup progress|outpost-setup__progress/);
  assert.match(setup, /\{departing \? <SetupWarp \/> : null\}/);
  assert.match(setup, /<SetupGalaxy depth=\{setupDepth\(step\)\} animate=\{step === "welcome"\}/, "Ready keeps the starfield still behind the controls");
  assert.match(setup, /step !== "ready" && step !== "permissions" \? \(/, "Ready has one way forward");
  assert.doesNotMatch(setup, /preview/, "setup has no preview mode that writes real settings");
  assert.doesNotMatch(styles, /\.outpost-setup__choice\b[^{]*\{[^}]*opacity:/, "answer labels stay visible throughout interaction");
  assert.match(styles, /overflow: clip;/, "focusing a field cannot scroll the setup canvas");
  assert.doesNotMatch(setup, /\u2014/, "no em dashes in setup copy");
});

test("setup never greets anyone by name, because Outpost has no account to know it from", async () => {
  const [setup, app, main, preload] = await Promise.all([
    readFile(new URL("../src/OutpostSetup.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../electron/main.mjs", import.meta.url), "utf8"),
    readFile(new URL("../electron/preload.cjs", import.meta.url), "utf8"),
  ]);
  assert.match(setup, /title="Welcome to Outpost\."/);
  assert.doesNotMatch(setup, /firstName|account\?\.name/);
  assert.doesNotMatch(app, /<OutpostSetup\s+account=/);
  assert.doesNotMatch(main, /orbit-user-name/);
  assert.doesNotMatch(preload, /userName/);
  await assert.rejects(readFile(new URL("../src/OrbitSignInGate.jsx", import.meta.url), "utf8"), "there is no sign-in screen");
});

test("setup titles never end on a lone word", async () => {
  const { titleWords } = await import("../src/onboarding.js");
  const setup = await readFile(new URL("../src/OutpostSetup.jsx", import.meta.url), "utf8");
  const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
  assert.match(setup, /const words = titleWords\(title\);/);
  assert.match(styles, /\.outpost-setup__copy h1 \{[^}]*text-wrap: balance;/);
  assert.deepEqual(titleWords("Welcome to Outpost, Alex."), ["Welcome", "to", "Outpost,\u00a0Alex."]);
  assert.deepEqual(titleWords("Use a browser?"), ["Use", "a\u00a0browser?"]);
  assert.deepEqual(titleWords("Welcome to Outpost."), ["Welcome", "to\u00a0Outpost."]);
  assert.deepEqual(titleWords("Welcome."), ["Welcome."]);
});

test("setup groups providers like Settings and offers Claude Code as a plan", async () => {
  const { PROVIDER_SECTIONS, providerSectionId, setupProviderSections, setupSectionFor } = await import("../src/providerSections.js");
  const sections = setupProviderSections();
  assert.deepEqual(sections.map((section) => section.id), PROVIDER_SECTIONS.map((section) => section.id));
  const [plans, keys, hosts] = sections;
  assert.deepEqual(plans.options.map((option) => option.value), ["openai-codex", "grok-build", "claude-code"]);
  assert.deepEqual(plans.options.map((option) => option.hint), ["Sign in with ChatGPT", "Sign in with Grok Build", "Uses your Claude Code CLI"]);
  assert.equal(plans.hint, "OpenAI Codex, Grok Build or Claude Code");
  assert.deepEqual(keys.options.map((option) => option.value), ["anthropic", "openai", "google", "meta"]);
  assert.ok(keys.options.every((option) => option.hint === ""), "API-key rows need no hint");
  assert.deepEqual(hosts.options.map((option) => option.value), ["fireworks", "openrouter"]);
  assert.equal(setupSectionFor("openrouter").id, "model-hosts");
  assert.equal(setupSectionFor("unknown").id, "subscriptions");
  assert.equal(providerSectionId({ value: "anthropic" }), "api-keys");

  const [settings, setup, app] = await Promise.all([
    readFile(new URL("../src/AppSettingsModal.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/OutpostSetup.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
  ]);
  assert.match(settings, /import \{ PROVIDER_SECTIONS, providerSectionId \} from "\.\/providerSections\.js";/, "Settings and setup share one grouping");
  assert.doesNotMatch(settings, /const PROVIDER_SECTIONS = /);
  assert.match(setup, /onUse=\{\(event\) => submitAndAdvance\(event, \(\) => onAiModelChange\?\.\(CLAUDE_CODE_PROVIDER_ID, CLAUDE_CODE_DEFAULT_MODEL\), "connect"\)\}/);
  assert.match(setup, /CLAUDE_CODE_LOGIN_COMMAND/);
  assert.doesNotMatch(setup + (await readFile(new URL("../src/providerSections.js", import.meta.url), "utf8")), /Sign in with Claude|Sign in to Claude/, "Outpost never offers a Claude sign-in; it runs the user's claude CLI");
  assert.match(app, /onAiRefreshProviders=\{refreshAiProviders\}/);
});

test("setup answers are big type and hovering never resizes the list", async () => {
  const [setup, styles] = await Promise.all([
    readFile(new URL("../src/OutpostSetup.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
  ]);
  assert.match(setup, /className="outpost-setup__choice-body"[\s\S]*className="outpost-setup__choice-index"[\s\S]*className="outpost-setup__choice-text"[\s\S]*className="outpost-setup__choice-arrow"/);
  assert.doesNotMatch(setup, /is-pair/, "pairs stack like every other answer");
  const hover = styles.match(/\.outpost-setup__choice.is-on:hover[^{]*\{[^}]*\}/g) || [];
  assert.ok(hover.length > 0);
  for (const rule of hover) {
    assert.doesNotMatch(rule, /\b(padding|height|margin|font-size|transform)\s*:/, `hover must not change layout: ${rule}`);
  }
  assert.doesNotMatch(styles, /--choice-push|outpost-setup__choice:hover::after|:hover \.outpost-setup__choice-arrow/);
});

test("first run keeps choices still and waits for browser permission before confirming", { skip: process.env.ORBIT_ELECTRON_TESTS !== "1" }, async () => {
  const { build } = await import("esbuild");
  const { chromium } = await import("playwright");
  const bundle = await build({
    stdin: {
      resolveDir: new URL("../src/", import.meta.url).pathname,
      loader: "jsx",
      contents: `
        import { createRoot } from "react-dom/client";
        import { OutpostSetup } from "./OutpostSetup";
        import "./styles.css";
        import "./motion.css";
        const permissions = { accessibility: false, screenRecording: false };
        let enabled = false;
        window.changes = [];
        const read = async () => ({ enabled, permissions, ready: permissions.accessibility && permissions.screenRecording, available: true });
        const desktopApi = {
          platform: "darwin",
          computerUseState: read,
          setComputerUse: async request => { enabled = request.enabled; window.changes.push(enabled); return read(); },
          requestCuaPermissions: async () => {},
          openCuaPermissionSettings: async pane => { permissions[pane === "Accessibility" ? "accessibility" : "screenRecording"] = true; },
        };
        const root = createRoot(document.getElementById("root"));
        window.showPicker = () => root.render(
          <OutpostSetup key="model" initialStep="agent" aiConnection={{
            configured: true, providerId: "openai-codex", model: "auto",
            models: [{ value: "auto", label: "Default" }, { value: "other", label: "Other" }],
          }} />
        );
        root.render(
          <OutpostSetup desktopApi={desktopApi}
            onComputerConnect={() => new Promise((resolve, reject) => { window.fail = () => reject(new Error("Try again")); })}
            onComputerDisconnect={async () => {}}
            onComplete={() => { window.completed = true; }}
          />
        );
      `,
    },
    bundle: true, write: false, jsx: "automatic", outdir: "out",
    loader: { ".woff2": "dataurl", ".svg": "dataurl", ".png": "dataurl" },
    define: { "import.meta.env": "{}", "process.env.NODE_ENV": '"production"' },
  });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 960, height: 720 } });
    page.setDefaultTimeout(4000);
    await page.setContent('<div id="root"></div>');
    await page.addStyleTag({ content: bundle.outputFiles.find(file => file.path.endsWith(".css")).text });
    await page.addScriptTag({ content: bundle.outputFiles.find(file => file.path.endsWith(".js")).text });
    const click = (name) => page.getByRole("button", { name }).click();
    await page.getByRole("heading", { name: "Welcome to Outpost." }).waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(() => Boolean(window.completed)), false);
    await click("Get started");
    const rows = page.locator(".outpost-setup__choice");
    await rows.first().waitFor();
    assert.equal(await page.getByRole("navigation").count(), 0);
    const active = () => rows.evaluateAll(buttons => buttons.map(button => {
      const arrow = button.querySelector(".outpost-setup__choice-arrow");
      return arrow.checkVisibility({ visibilityProperty: true, opacityProperty: true });
    }));
    await rows.nth(1).hover();
    assert.deepEqual(await active(), [false, true, false]);
    await page.mouse.move(12, 30);
    assert.deepEqual(await active(), [true, false, false]);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await page.getByRole("heading", { name: "Whose API key?" }).waitFor();
    await click("Back");
    await click("Skip AI setup");
    const bounds = await rows.first().boundingBox();
    for (const i of [0, 1, 0, 1, 0]) {
      await rows.nth(i).hover();
      assert.deepEqual(await active(), [i === 0, i === 1]);
      assert.deepEqual(await rows.first().boundingBox(), bounds);
      assert.ok(await rows.evaluateAll(buttons => buttons.every(button =>
        button.querySelector("strong").checkVisibility({ visibilityProperty: true, opacityProperty: true }))));
    }
    await click("Yes, allow browsing");
    assert.equal(await rows.first().isDisabled(), true);
    assert.equal(await page.locator(".is-confirmed").count(), 0);
    await page.evaluate(() => window.fail());
    await page.getByRole("alert").waitFor();
    await click("No, use search only");
    await page.locator('[data-step="desktop"]').waitFor();
    await click("Skip");
    await page.locator('[data-step="notifications"]').waitFor();
    await click("Back");
    assert.deepEqual(await page.evaluate(() => window.changes), []);
    await click("Yes, enable Computer Use");
    await click("Allow Accessibility");
    await click("Allow Screen Recording");
    await click("Continue");
    await click("Back");
    await click("Back");
    await click("No, turn it off");
    await page.locator('[data-step="notifications"]').waitFor();
    assert.deepEqual(await page.evaluate(() => window.changes), [true, false]);
    await click("Yes, notify me");
    await page.locator('[data-step="ready"]').waitFor();
    assert.equal(await page.locator(".outpost-setup-galaxy").getAttribute("data-animate"), "false");
    await page.getByRole("button", { name: "Enter Outpost" }).click({ trial: true });
    await click("Back");
    await page.locator('[data-step="notifications"]').waitFor();
    await click("Back");
    await click("Back");
    await page.locator('[data-step="browser"]').waitFor();
    assert.equal(await page.getByRole("alert").count(), 0);
    await page.evaluate(() => window.showPicker());
    await click("Default model");
    await page.getByRole("listbox").waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("listbox").waitFor({ state: "hidden" });
    assert.equal(await page.locator("main").getAttribute("data-step"), "agent");
  } finally {
    await browser.close();
  }
});
