import { CLAUDE_CODE_PROVIDER_ID } from "../electron/ai/claude-code-provider.mjs";
import { FEATURED_PROVIDER_IDS, migrateProviderId, providerDefinition } from "../electron/ai/provider-registry.mjs";

export const SETUP_STEPS = [
  { id: "welcome", label: "Hello" },
  { id: "access", label: "Access" },
  { id: "models", label: "Models" },
  { id: "connect", label: "Connect" },
  { id: "agent", label: "Agent" },
  { id: "browser", label: "Browser Use" },
  { id: "desktop", label: "Computer Use" },
  { id: "permissions", label: "Mac permissions" },
  { id: "notifications", label: "Alerts" },
  { id: "ready", label: "Ready" },
];

export const TERMS_URL = "https://outpost.computer/terms";
export const PRIVACY_URL = "https://outpost.computer/privacy";

/**
 * The effective date of the terms people are asked to agree to. Change it only
 * when the terms change in a way that matters: everyone is asked again.
 */
export const TERMS_VERSION = "2026-12-31";

export const SETUP_STEP_ALIASES = {
  notify_completed: "notifications",
  notify_needs_input: "notifications",
  notify_routines: "notifications",
};

export const YES_NO = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
];

export const SETUP_HANDOFF_MS = 1180;

/** How long a picked choice shows its check before the next question slides in. */
export const SETUP_CHOICE_CONFIRM_MS = 180;

/** How long a successful sign-in or saved key shows "Connected" before moving on. */
export const SETUP_CONNECTED_MS = 460;

/** 1 when `to` comes after `from` in the walkthrough, -1 when it comes before. */
export function setupDirection(from, to) {
  const index = (id) => SETUP_STEPS.findIndex((step) => step.id === id);
  return index(to) < index(from) ? -1 : 1;
}

/** How deep into the galaxy the camera sits, from 0 on hello to 1 when ready. */
export function setupDepth(step) {
  const index = SETUP_STEPS.findIndex((item) => item.id === step);
  return index <= 0 ? 0 : Math.round((index / (SETUP_STEPS.length - 1)) * 100) / 100;
}

export function prefersReducedMotion(media = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")) {
  return Boolean(media?.matches);
}

export function setupHandoffIntent({ reducedMotion = false } = {}) {
  return reducedMotion ? { type: "complete" } : { type: "depart", duration: SETUP_HANDOFF_MS };
}

/**
 * Title words for the setup rise-in. The last two stay joined by a no-break
 * space so a title never ends on a lone word.
 */
export function titleWords(title) {
  const words = String(title || "").split(" ").filter(Boolean);
  if (words.length < 3) return words;
  return [...words.slice(0, -2), `${words.at(-2)}\u00a0${words.at(-1)}`];
}

export function emptySetupAnswers() {
  return snapshotSetup();
}

export function firstName(name, email) {
  const first = String(name || "").trim().split(/\s+/).find(Boolean);
  if (first) {
    return first;
  }

  const local = String(email || "").split("@")[0].replace(/[._-]+/g, " ").trim().split(/\s+/).find(Boolean);
  return local || "there";
}

export function snapshotSetup(state = {}) {
  const migrated = migrateProviderId(state.provider);
  const provider = FEATURED_PROVIDER_IDS.includes(migrated) || migrated === CLAUDE_CODE_PROVIDER_ID || migrated === "grok-build" ? migrated : "";

  return {
    provider,
    model: String(state.model || "").trim(),
    browser: Boolean(state.browser ?? state.computer),
    desktop: Boolean(state.desktop),
    notify_completed: state.notify_completed !== false,
    notify_needs_input: state.notify_needs_input !== false,
    notify_routines: Boolean(state.notify_routines),
  };
}

export function normalizeSetupAnswers(answers = {}) {
  return snapshotSetup(answers);
}

export function accountKey(account) {
  return String(account?.id || account?.email || "").trim();
}

export function hasCompletedSetup(setup, account) {
  if (!setup?.completedAt) return false;
  const key = accountKey(account);
  if (!key || !setup.accountId) return true;
  return setup.accountId === key;
}

export function completeSetup(account, answers, now = new Date()) {
  return {
    completedAt: now.toISOString(),
    accountId: accountKey(account),
    answers: snapshotSetup(answers),
    terms: { version: TERMS_VERSION, agreedAt: now.toISOString() },
  };
}

/** True for someone who finished setup before the current terms. Setup asks everyone else. */
export function needsTermsAgreement(setup) {
  return hasCompletedSetup(setup, null) && String(setup.terms?.version || "") < TERMS_VERSION;
}

export function agreeToTerms(setup, now = new Date()) {
  return { ...setup, terms: { version: TERMS_VERSION, agreedAt: now.toISOString() } };
}

export function isSetupStep(id) {
  return SETUP_STEPS.some((step) => step.id === id);
}

export function setupStepFromSearch(search = "") {
  const query = String(search || "");
  const requested = new URLSearchParams(query.startsWith("?") ? query.slice(1) : query).get("step");
  const id = SETUP_STEP_ALIASES[requested] || requested;
  return SETUP_STEPS.some((step) => step.id === id) ? id : "welcome";
}

export function setupNotificationsOn(preferences = {}) {
  return Boolean(preferences.notifyCompleted || preferences.notifyNeedsInput || preferences.notifyRoutines);
}

export function applySetupNotifications(enabled) {
  return {
    notifyCompleted: enabled,
    notifyNeedsInput: enabled,
    notifyRoutines: false,
  };
}

export function setupRecap(answers) {
  const snapshot = snapshotSetup(answers);
  const provider = snapshot.provider ? providerDefinition(snapshot.provider).label : null;

  const alerts = snapshot.notify_completed || snapshot.notify_needs_input || snapshot.notify_routines;

  return [
    snapshot.model || provider,
    snapshot.browser ? "Browser Use" : null,
    snapshot.desktop ? "Computer Use" : null,
    alerts ? "Alerts" : null,
  ].filter(Boolean);
}

export function currentSetupSnapshot({
  aiConnection,
  computerConnection,
  desktopEnabled,
  preferences,
} = {}) {
  return snapshotSetup({
    provider: aiConnection?.configured === false ? "" : aiConnection?.providerId,
    model: aiConnection?.configured === false ? "" : aiConnection?.modelLabel || aiConnection?.model,
    browser: computerConnection?.configured,
    desktop: desktopEnabled,
    notify_completed: preferences?.notifyCompleted,
    notify_needs_input: preferences?.notifyNeedsInput,
    notify_routines: preferences?.notifyRoutines,
  });
}

export function setupStepContext({
  aiProviderDraft = "openai-codex",
  aiConnection = {},
  browserConfigured = false,
  desktopAvailable = false,
  needsPermissions = false,
} = {}) {
  return {
    aiProviderDraft,
    aiConnection,
    browserConfigured: Boolean(browserConfigured),
    desktopAvailable,
    needsPermissions,
  };
}

export function isSetupStepVisible(id, context = {}) {
  const draft = String(context.aiProviderDraft || "openai-codex");
  const active = Boolean(context.aiConnection?.configured && migrateProviderId(context.aiConnection?.providerId) === migrateProviderId(draft));

  if (id === "desktop") return Boolean(context.desktopAvailable);
  if (id === "permissions") return Boolean(context.desktopAvailable && context.needsPermissions);

  if (id === "connect") {
    return !active;
  }

  if (id === "agent") {
    return active && Boolean(context.aiConnection?.models?.length);
  }

  return SETUP_STEPS.some((step) => step.id === id);
}

/** Skip the remaining follow-ups for this question, including provider sign-in. */
export function skipSetupStep(step, context) {
  if (["access", "models", "connect", "agent"].includes(step)) return "browser";
  if (step === "desktop") return "notifications";
  return adjacentSetupStep(step, 1, context);
}

export function setupArrowIntent(key, { choiceIndex = -1, choiceCount = 0 } = {}) {
  if (key !== "ArrowRight" && key !== "ArrowLeft" && key !== "ArrowDown" && key !== "ArrowUp") {
    return null;
  }

  if (choiceCount <= 0) {
    return { type: "ignore" };
  }

  const current = Math.max(choiceIndex, 0);
  const next = key === "ArrowRight" || key === "ArrowDown"
    ? (current + 1) % choiceCount
    : (current - 1 + choiceCount) % choiceCount;

  return next === current ? { type: "ignore" } : { type: "focus", index: next };
}

export function isSetupFormStep(id) {
  return id === "connect";
}

export function setupEnterIntent(step, { editingText = false, formCanSubmit = false, formBusy = false, onContinue = false } = {}) {
  if (!onContinue && isSetupFormStep(step) && formCanSubmit) {
    return { type: "submit" };
  }

  if (!onContinue && isSetupFormStep(step) && formBusy) {
    return { type: "ignore" };
  }

  if (editingText) {
    return { type: "ignore" };
  }

  return { type: "advance" };
}

export function adjacentSetupStep(id, direction, context = {}) {
  const currentIndex = SETUP_STEPS.findIndex((step) => step.id === id);
  if (currentIndex < 0) {
    return direction > 0 ? "ready" : "welcome";
  }

  for (let index = currentIndex + direction; index >= 0 && index < SETUP_STEPS.length; index += direction) {
    if (isSetupStepVisible(SETUP_STEPS[index].id, context)) {
      return SETUP_STEPS[index].id;
    }
  }

  return direction > 0 ? "ready" : "welcome";
}
