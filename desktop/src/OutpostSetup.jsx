import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check } from "@phosphor-icons/react";
import { providerDefinition } from "../electron/ai/provider-registry.mjs";
import { CLAUDE_CODE_DEFAULT_MODEL, CLAUDE_CODE_INSTALL_URL, CLAUDE_CODE_LOGIN_COMMAND, CLAUDE_CODE_PROVIDER_ID } from "../electron/ai/claude-code-provider.mjs";
import { openExternal } from "./canvasClient";
import { setupProviderSections, setupSectionFor } from "./providerSections.js";
import { Button } from "./Button";
import { ComputerUsePermissions, useComputerUse } from "./ComputerUseSettings";
import { CustomSelect } from "./CustomSelect";
import { Field, Input } from "./Input";
import { ProviderIcon } from "./ProviderIcon";
import { SetupGalaxy } from "./SetupGalaxy";
import { DomeMark } from "./DomeMark.jsx";
import {
  SETUP_CHOICE_CONFIRM_MS,
  SETUP_CONNECTED_MS,
  SETUP_HANDOFF_MS,
  PRIVACY_URL,
  TERMS_URL,
  YES_NO,
  adjacentSetupStep,
  applySetupNotifications,
  currentSetupSnapshot,
  prefersReducedMotion,
  isSetupStep,
  setupArrowIntent,
  setupDepth,
  setupDirection,
  setupEnterIntent,
  setupHandoffIntent,
  setupNotificationsOn,
  setupRecap,
  skipSetupStep,
  setupStepContext,
  setupStepFromSearch,
  titleWords,
} from "./onboarding";

/** How someone pays for AI, grouped the same way as Settings > Providers. */
const ACCESS_SECTIONS = setupProviderSections().map((section) => ({ ...section, label: section.choice }));

export function OutpostSetup({
  initialStep,
  aiConnection = {},
  aiProviderDraft = "openai-codex",
  aiApiKey = "",
  aiConfigState = { saving: false, error: "" },
  onAiProviderChange,
  onAiApiKeyChange,
  onAiConnect,
  onAiModelChange,
  onAiRefreshProviders,
  computerConnection = {},
  computerConfigState = { saving: false, error: "" },
  onComputerConnect,
  onComputerDisconnect,
  desktopApi = window.outpost,
  preferences = {},
  onPreferenceChange,
  departing = false,
  onDepart,
  onComplete,
}) {
  const [step, setStep] = useState(() => (isSetupStep(initialStep) ? initialStep : setupStepFromSearch(typeof window === "undefined" ? "" : window.location.search)));
  const desktop = useComputerUse(desktopApi);
  const desktopAvailable = Boolean(desktopApi?.setComputerUse && desktopApi.platform === "darwin" && desktop.state?.available !== false);
  const [starting, setStarting] = useState(false);
  const [direction, setDirection] = useState(1);
  const [confirmed, setConfirmed] = useState(null);
  const [connected, setConnected] = useState(false);
  const [checkingClaudeCode, setCheckingClaudeCode] = useState(false);
  const [accessId, setAccessId] = useState(() => setupSectionFor(aiProviderDraft, ACCESS_SECTIONS).id);
  const access = ACCESS_SECTIONS.find((section) => section.id === accessId) || ACCESS_SECTIONS[0];
  const [highlight, setHighlight] = useState(null);
  const [hovered, setHovered] = useState(null);
  const [browserFailure, setBrowserFailure] = useState(null);
  const browserError = browserFailure && (browserFailure.message || computerConfigState.error || "Could not save Browser Use. Try again.");
  const [connecting, setConnecting] = useState(false);
  const history = useRef([]);
  const stage = useRef(null);
  const busy = starting || desktop.saving || confirmed !== null || connecting || connected || checkingClaudeCode || aiConfigState.saving || computerConfigState.saving;
  const advanceTimer = useRef(0);
  const completeRef = useRef(onComplete);
  const snapshotRef = useRef(null);
  const draftProvider = providerDefinition(aiProviderDraft);
  const draftHasSavedApiKey = Boolean(aiConnection.savedProviderIds?.includes(draftProvider.value));
  function stepContext(overrides = {}) {
    return setupStepContext({
      aiProviderDraft,
      aiConnection,
      browserConfigured: computerConnection.configured,
      desktopAvailable,
      ...overrides,
    });
  }

  const context = stepContext();
  const activeChoice = hovered || selectedValue(step);
  const snapshot = useMemo(
    () => currentSetupSnapshot({ aiConnection, computerConnection, desktopEnabled: desktop.state?.enabled, preferences }),
    [aiConnection, computerConnection, desktop.state?.enabled, preferences],
  );
  const desktopPending = snapshot.desktop && !desktop.state?.ready;
  const recap = setupRecap(desktopPending ? { ...snapshot, desktop: false } : snapshot);
  completeRef.current = onComplete;
  snapshotRef.current = snapshot;

  useEffect(() => {
    const title = document.title;
    document.title = "Set up Outpost";
    return () => { document.title = title; };
  }, []);

  useEffect(() => () => window.clearTimeout(advanceTimer.current), []);

  useEffect(() => {
    if (!departing) {
      return undefined;
    }

    const timer = window.setTimeout(() => completeRef.current?.(snapshotRef.current), SETUP_HANDOFF_MS);
    return () => window.clearTimeout(timer);
  }, [departing]);

  useLayoutEffect(() => {
    stage.current.scrollTop = 0;
    const target = stage.current.querySelector("input") || stage.current.querySelector("h1");
    target?.focus({ preventScroll: true });
  }, [step]);

  useLayoutEffect(() => {
    if (step === "connect" && aiConfigState.error && !busy) {
      stage.current.querySelector("input")?.focus();
    }
  }, [step, aiConfigState.error, busy]);

  useEffect(() => {
    function onKey(event) {
      if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.target !== document.body && !event.target.closest?.(".outpost-setup")) return;
      if (document.querySelector(".custom-select.is-open")) return;
      if (departing || busy || (event.repeat && !event.key.startsWith("Arrow"))) {
        if (event.key === "Enter" || event.key === "Escape") event.preventDefault();
        return;
      }
      const choiceFocused = event.target.closest?.(".outpost-setup__choice");
      if (choiceFocused && (event.key === "Enter" || event.key === " ")) {
        event.preventDefault();
        choose(step, activeChoice);
        return;
      }
      if (event.key === "Enter") {
        // Let focused buttons (including Back, Skip and the picker) activate normally.
        if (event.target.closest?.("button")) return;
        const form = stage.current.querySelector("form");
        const submit = form?.querySelector("button[type=submit]");
        const intent = setupEnterIntent(step, {
          editingText: isEditingText(),
          formCanSubmit: submit && !submit.disabled,
          formBusy: Boolean(form && submit?.disabled),
        });
        event.preventDefault();
        if (intent.type === "submit") form.requestSubmit();
        if (intent.type === "advance") advance();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        if (step !== "welcome" && step !== "ready" && !isEditingText()) skip();
        return;
      }
      if (isEditingText()) return;
      if (event.key === "Backspace" && step !== "welcome") {
        event.preventDefault();
        back();
        return;
      }
      const options = optionsFor(step);
      if (!options) return;
      const intent = setupArrowIntent(event.key, {
        choiceIndex: options.findIndex((option) => option.value === activeChoice),
        choiceCount: options.length,
      });
      if (intent?.type === "focus") {
        event.preventDefault();
        setHovered(null);
        stage.current.querySelectorAll(".outpost-setup__choice")[intent.index]?.focus();
      }
      const option = options[Number(event.key) - 1];
      if (option) {
        event.preventDefault();
        choose(step, option.value);
      }
    }
    // Check the picker before its document handler closes it on Escape.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  function optionsFor(id) {
    if (id === "access") return ACCESS_SECTIONS;
    if (id === "models") return access.options;
    if (id === "browser" || id === "notifications" || id === "desktop") return YES_NO;
    return null;
  }

  function goTo(id) {
    window.clearTimeout(advanceTimer.current);
    const direction = setupDirection(step, id);
    if (direction > 0) history.current.push(step);
    if (step === "connect") onAiApiKeyChange?.("");
    setStarting(false);
    setDirection(direction);
    setConfirmed(null);
    setConnected(false);
    setHighlight(null);
    setHovered(null);
    setBrowserFailure(null);
    setStep(id);
  }

  function back() {
    if (busy) return;
    let previous = history.current.pop();
    // Once connected, going back should never restart authentication.
    if (previous === "connect" && aiConnection.configured && aiConnection.providerId === aiProviderDraft) {
      previous = history.current.pop();
    }
    goTo(previous || adjacentSetupStep(step, -1, context));
  }

  function skip() {
    if (busy) return;
    if (step === "welcome") return finish();
    goTo(skipSetupStep(step, context));
  }

  function advance() {
    if (busy) return;
    if (step === "ready") return finish();
    if (step === "welcome" && !prefersReducedMotion()) {
      setStarting(true);
      advanceTimer.current = window.setTimeout(() => goTo("access"), 180);
      return;
    }
    if (optionsFor(step)) return choose(step, activeChoice);
    goTo(adjacentSetupStep(step, 1, context));
  }

  function finish() {
    window.clearTimeout(advanceTimer.current);
    if (departing) {
      return;
    }

    const intent = setupHandoffIntent({ reducedMotion: prefersReducedMotion() });
    if (intent.type === "depart" && onDepart) {
      onDepart(snapshot);
      return;
    }

    onComplete?.(snapshot);
  }

  async function submitAndAdvance(event, handler, id) {
    event.preventDefault();
    if (busy) return;
    setConnecting(true);
    try {
      const result = await handler?.(event);
      if (!result) return;
      const next = adjacentSetupStep(id, 1, stepContext({
        aiProviderDraft: result.providerId || aiProviderDraft,
        aiConnection: result,
      }));
      setConnected(true);
      advanceTimer.current = window.setTimeout(() => goTo(next), prefersReducedMotion() ? 0 : SETUP_CONNECTED_MS);
    } finally {
      setConnecting(false);
    }
  }

  function selectedValue(id) {
    if (highlight) return highlight;
    if (id === "access") return accessId;
    if (id === "models") return access.options.find((option) => option.value === aiProviderDraft)?.value || access.options[0].value;
    if (id === "desktop") return desktop.state?.enabled ? "yes" : "no";
    if (id === "browser") return computerConnection.configured ? "yes" : "no";
    if (id === "notifications") return setupNotificationsOn(preferences) ? "yes" : "no";
    return "";
  }

  async function choose(id, value) {
    if (busy) return;
    setHovered(null);
    let nextContext = context;
    if (id === "access") setAccessId(value);
    if (id === "models") {
      onAiProviderChange?.(value);
      nextContext = stepContext({ aiProviderDraft: value });
    }
    if (id === "browser") {
      setBrowserFailure(null);
      setHighlight(value);
      setConnecting(true);
      try {
        const result = await (value === "yes" ? onComputerConnect() : onComputerDisconnect());
        if (result === false) {
          setBrowserFailure({ message: "" });
          return;
        }
      } catch (error) {
        setBrowserFailure({ message: error?.message });
        return;
      } finally {
        setConnecting(false);
      }
    }
    if (id === "desktop") {
      if (!desktop.state?.available) return;
      setHighlight(value);
      const enabled = value === "yes";
      const result = desktop.state.enabled === enabled ? desktop.state : await desktop.setEnabled(enabled);
      if (!result) return;
      nextContext = stepContext({ needsPermissions: result.enabled && !result.ready });
    }
    setConfirmed(value);
    if (id === "notifications") onPreferenceChange?.(applySetupNotifications(value === "yes"));
    advanceTimer.current = window.setTimeout(() => {
      goTo(adjacentSetupStep(id, 1, nextContext));
    }, prefersReducedMotion() ? 0 : SETUP_CHOICE_CONFIRM_MS);
  }

  const choiceProps = {
    busy,
    confirmed,
    selected: activeChoice,
    onHover: setHovered,
    onHighlight: (value) => {
      setHovered(null);
      setHighlight(value);
    },
  };

  return (
    <main
      className={`outpost-setup${departing ? " is-departing" : ""}`}
      data-step={step}
      data-starting={starting || undefined}
      aria-label="Set up Outpost"
      aria-hidden={departing || undefined}
      inert={departing || undefined}
    >
      {/* Keep the sky still behind the Ready controls. Restarting individual star
          animations here creates hundreds of overlapping compositor layers. */}
      <SetupGalaxy depth={setupDepth(step)} animate={step === "welcome"} />
      {departing ? <SetupWarp /> : null}
      <div className="outpost-setup__drag" aria-hidden="true" />
      <header className="outpost-setup__header">
        <div className="outpost-setup__brand">
          <DomeMark small />
          <span>Outpost</span>
        </div>
      </header>

      <section ref={stage} className="outpost-setup__stage">
        <div key={step} className="outpost-setup__panel" data-direction={direction > 0 ? "forward" : "back"}>
          {step === "welcome" ? (
            <Question
              mark
              title="Welcome to Outpost."
              copy="Your projects, Todos, and code live on this Mac. Connect an AI account to put Outpost to work."
            >
              <p className="outpost-setup__legal">
                By choosing Get started or Skip setup, you agree to the{" "}
                <button type="button" className="outpost-setup__link" onClick={() => openExternal(TERMS_URL)}>Terms of use</button>.
                {" "}See also the{" "}
                <button type="button" className="outpost-setup__link" onClick={() => openExternal(PRIVACY_URL)}>Privacy notice</button>.
              </p>
            </Question>
          ) : null}

          {step === "access" ? (
            <Question title="How will you connect AI?" copy="Choose one to start. You can add more in Settings.">
              <ChoiceList options={ACCESS_SECTIONS} {...choiceProps} onChoose={(value) => choose("access", value)} />
            </Question>
          ) : null}

          {step === "models" ? (
            <Question title={access.question} copy={access.id === "subscriptions" ? "Use your existing subscription without an API key." : "Pick one to connect. You can add others later in Settings."}>
              <ChoiceList options={access.options} providers {...choiceProps} onChoose={(value) => choose("models", value)} />
            </Question>
          ) : null}

          {step === "connect" && draftProvider.value === CLAUDE_CODE_PROVIDER_ID ? (
            <ClaudeCodeConnect
              status={aiConnection.claudeCode || {}}
              checking={checkingClaudeCode}
              connected={connected}
              saving={connecting || aiConfigState.saving}
              error={aiConfigState.error}
              onCheck={async () => {
                setCheckingClaudeCode(true);
                try {
                  await onAiRefreshProviders?.();
                } finally {
                  setCheckingClaudeCode(false);
                }
              }}
              onUse={(event) => submitAndAdvance(event, () => onAiModelChange?.(CLAUDE_CODE_PROVIDER_ID, CLAUDE_CODE_DEFAULT_MODEL), "connect")}
            />
          ) : null}

          {step === "connect" && draftProvider.value !== CLAUDE_CODE_PROVIDER_ID ? (
            <Question
              title={draftProvider.value === "openai-codex" ? "Sign in to ChatGPT." : draftProvider.requiresConnection ? `Sign in to ${draftProvider.label}.` : draftProvider.requiresApiKey ? `Add your ${draftProvider.label} key.` : `Connect ${draftProvider.label}.`}
              copy={draftProvider.requiresApiKey
                ? (draftHasSavedApiKey ? "A key is already saved. Paste a new one to replace it, or skip to keep it." : "Outpost saves this key on your Mac. Your provider bills you for usage.")
                : draftProvider.requiresConnection ? draftProvider.connectionHint : "Outpost uses the account you're already signed in with."}
            >
              <div className="outpost-setup__form">
                <form onSubmit={(event) => submitAndAdvance(event, onAiConnect, "connect")}>
                  {draftProvider.requiresApiKey ? (
                    <Field label="API key">
                      <Input
                        kind="short"
                        disabled={busy}
                        type="password"
                        mono
                        value={aiApiKey}
                        onChange={(event) => onAiApiKeyChange?.(event.target.value)}
                        placeholder={draftHasSavedApiKey ? aiConnection.savedApiKeyMasks?.[draftProvider.value] || "Saved API key" : draftProvider.apiKeyPlaceholder}
                        autoComplete="off"
                      />
                    </Field>
                  ) : null}
                  <SetupAction
                    type="submit"
                    connected={connected}
                    disabled={busy || (draftProvider.requiresApiKey && !aiApiKey.trim() && !draftHasSavedApiKey)}
                  >
                    {connected ? "Connected" : connecting || aiConfigState.saving ? (draftProvider.requiresConnection ? (draftProvider.connectionPendingLabel || "Signing in…") : "Checking your key…") : draftProvider.connectionLabel || `Connect ${draftProvider.label}`}
                  </SetupAction>
                  {aiConfigState.error ? <p className="outpost-setup__alert" role="alert">{aiConfigState.error}</p> : null}
                </form>
              </div>
            </Question>
          ) : null}

          {step === "agent" ? (
            <Question title="Which model should Outpost start with?" copy="New chats use this one. You can switch any time from the composer.">
              <div className="outpost-setup__form">
                {aiConnection.models?.length ? (
                  <CustomSelect disabled={busy} label="Default model" value={aiConnection.model} options={aiConnection.models} onChange={onAiModelChange} />
                ) : (
                  <p className="outpost-setup__note">Connect a provider first, then pick a model here.</p>
                )}
                {aiConfigState.error && <p role="alert" className="outpost-setup__alert">{aiConfigState.error}</p>}
              </div>
            </Question>
          ) : null}

          {step === "browser" ? (
            <Question title="Use a browser?" copy="Outpost can open pages in its own isolated browser and click through sites for you. Web search works either way.">
              <ChoiceList options={YES_NO} {...choiceProps} labels={{ yes: "Yes, allow browsing", no: "No, use search only" }} onChoose={(value) => choose("browser", value)} />
              {browserError ? <p className="outpost-setup__alert" role="alert">{browserError}</p> : null}
            </Question>
          ) : null}

          {step === "desktop" ? (
            <Question title="Use desktop apps?" copy="Computer Use lets Outpost see your screen and click or type in other apps on this Mac. It works independently of Browser Use.">
              {desktop.state?.available ? (
                <ChoiceList options={YES_NO} {...choiceProps} labels={{ yes: "Yes, enable Computer Use", no: desktop.state.enabled ? "No, turn it off" : "No, keep it off" }} onChoose={(value) => choose("desktop", value)} />
              ) : desktop.error ? (
                <SetupAction onClick={desktop.refresh}>Check again</SetupAction>
              ) : (
                <p role="status">{desktop.state ? "Computer Use is unavailable on this Mac." : "Checking this Mac…"}</p>
              )}
              {desktop.error && <p className="outpost-setup__alert" role="alert">{desktop.error}</p>}
            </Question>
          ) : null}

          {step === "permissions" ? (
            <Question title="Mac permissions" copy={desktop.state?.ready ? "Outpost has the access it needs." : "Allow both in System Settings, or finish later in Outpost Settings under Computer Use."}>
              {desktop.state?.enabled && (
                <div className="outpost-setup__permissions">
                  <ComputerUsePermissions computer={desktop} />
                </div>
              )}
              {desktop.error && <p className="outpost-setup__alert" role="alert">{desktop.error}</p>}
            </Question>
          ) : null}

          {step === "notifications" ? (
            <Question title="Want a heads-up?" copy="Get a Mac notification when Outpost finishes a task or needs an answer from you.">
              <ChoiceList options={YES_NO} {...choiceProps} labels={{ yes: "Yes, notify me", no: "No, keep alerts off" }} onChoose={(value) => choose("notifications", value)} />
            </Question>
          ) : null}

          {step === "ready" ? (
            <Question
              mark
              title={aiConnection.configured ? "You're ready to go." : "Your workspace is ready."}
              copy={desktopPending
                ? "Finish setting up Computer Use in Settings to let Outpost use desktop apps."
                : aiConnection.configured
                  ? "Try asking Outpost to turn your notes into Todos."
                  : "You can organize projects and Todos now. To chat, connect an AI account in Settings under Providers."}
            >
              {recap.length > 0 ? (
                <ul className="outpost-setup__recap" aria-label="Your setup">
                  {recap.map((item, index) => (
                    <li key={item} style={{ "--i": index }}>
                      <Check size={12} weight="bold" aria-hidden="true" />
                      {item}
                    </li>
                  ))}
                </ul>
              ) : null}
            </Question>
          ) : null}
        </div>
      </section>

      <footer className="outpost-setup__footer">
        {step !== "welcome" && (
          <button type="button" className="outpost-setup__back" onClick={back} disabled={busy}>
            <ArrowLeft size={14} weight="bold" /> Back
          </button>
        )}
        {step !== "ready" && step !== "permissions" ? (
          <button type="button" className="outpost-setup__skip" disabled={busy} onClick={skip}>
            {step === "welcome" ? "Skip setup" : step === "access" || step === "models" ? "Skip AI setup" : "Skip"}
          </button>
        ) : null}
        {step !== "connect" && (
          <Button variant="primary" className="outpost-setup__continue" disabled={busy || (step === "desktop" && !desktop.state?.available)} onClick={advance}>
            {step === "welcome" ? "Get started" : step === "ready" ? "Enter Outpost" : step === "permissions" && desktopPending ? "Finish later" : "Continue"}
            <ArrowRight size={16} weight="bold" aria-hidden="true" />
          </Button>
        )}
      </footer>

    </main>
  );
}

function SetupAction({ children, connected = false, ...props }) {
  return (
    <Button variant="outline" className={`outpost-setup__action${connected ? " is-connected" : ""}`} {...props}>
      {children}
      {connected ? <Check size={14} weight="bold" /> : <ArrowRight size={14} weight="bold" />}
    </Button>
  );
}

/** One question. The title rises in a word at a time; `mark` puts the moving logo above it. */
function Question({ title, copy, mark = false, children }) {
  const words = titleWords(title);
  return (
    <div className="outpost-setup__question" style={{ "--words": words.length }}>
      {mark ? <DomeMark working className="outpost-setup__mark" /> : null}
      <div className="outpost-setup__copy">
        <h1 tabIndex={-1} aria-label={title}>
          {words.map((word, index) => (
            <span key={index} aria-hidden="true" style={{ "--w": index }}>{word}{index < words.length - 1 ? " " : ""}</span>
          ))}
        </h1>
        <p>{copy}</p>
      </div>
      {children}
    </div>
  );
}

/**
 * Claude Code signs in through its own `claude` program, the same as Settings:
 * once it is signed in, one click makes it the default; until then, show the
 * Terminal command and a Check again button.
 */
function ClaudeCodeConnect({ status, checking, connected, saving, error, onCheck, onUse }) {
  const ready = Boolean(status.installed && status.signedIn);
  if (ready) {
    return (
      <Question
        title="Use Claude Code?"
        copy={`Claude Code${status.version ? ` ${status.version}` : ""} is signed in${status.authMethod === "claude.ai" ? " with your Claude account" : ""}. Outpost runs it for you, and usage counts against your own plan.`}
      >
        <div className="outpost-setup__form">
          <form onSubmit={onUse}>
            <SetupAction type="submit" connected={connected} disabled={connected || saving}>
              {connected ? "Connected" : saving ? "Switching…" : "Use Claude Code"}
            </SetupAction>
            {error ? <p className="outpost-setup__alert" role="alert">{error}</p> : null}
          </form>
        </div>
      </Question>
    );
  }
  return (
    <Question
      title={status.installed ? "Finish setting up Claude Code." : "Set up Claude Code."}
      copy={status.installed
        ? "Outpost uses the Claude Code you have installed. Sign it in by running this in Terminal, then check again."
        : "Outpost uses your own Claude Code. Install it, sign it in by running this in Terminal, then check again."}
    >
      <div className="outpost-setup__form">
        <form onSubmit={(event) => { event.preventDefault(); onCheck(); }}>
          <code className="outpost-setup__command">{CLAUDE_CODE_LOGIN_COMMAND}</code>
          <span className="outpost-setup__actions">
            <SetupAction type="submit" disabled={checking}>{checking ? "Checking…" : "Check again"}</SetupAction>
            {!status.installed ? (
              <button type="button" className="outpost-setup__link" onClick={() => openExternal(CLAUDE_CODE_INSTALL_URL)}>Install guide</button>
            ) : null}
          </span>
        </form>
      </div>
    </Question>
  );
}

function ChoiceList({ options, labels, providers, selected, confirmed, busy, onHover, onHighlight, onChoose }) {
  return (
    <div className="outpost-setup__choices" onPointerLeave={() => onHover(null)}>
      {options.map((option, index) => {
        const isConfirmed = confirmed === option.value;
        return (
          <button
            key={option.value}
            type="button"
            className={`outpost-setup__choice${(confirmed || selected) === option.value ? " is-on" : ""}${isConfirmed ? " is-confirmed" : ""}`}
            onPointerMove={(event) => {
              // A new question can appear under a stationary cursor. Wait for movement.
              if (!busy && event.pointerType !== "touch") onHover(option.value);
            }}
            onFocus={() => onHighlight(option.value)}
            aria-keyshortcuts={String(index + 1)}
            disabled={busy}
            onClick={() => onChoose(option.value)}
          >
            <span className="outpost-setup__choice-body">
              <span className="outpost-setup__choice-index" aria-hidden="true">{isConfirmed ? <Check size={14} weight="bold" aria-hidden="true" /> : index + 1}</span>
              {providers && <ProviderIcon providerId={option.value} className="outpost-setup__provider" />}
              <span className="outpost-setup__choice-text">
                <strong>{labels?.[option.value] ?? option.label}</strong>
                {option.hint ? <small>{option.hint}</small> : null}
              </span>
              <ArrowRight size={20} className="outpost-setup__choice-arrow" aria-hidden="true" />
            </span>
          </button>
        );
      })}
    </div>
  );
}

const WARP_STREAKS = Array.from({ length: 56 }, (_, index) => {
  const turn = (index * 137.508) % 360;
  return { angle: turn, delay: (index % 7) * 26, length: 60 + ((index * 53) % 140), start: 40 + ((index * 29) % 160) };
});

/** Stars streaking past the camera while setup flies into the app. */
function SetupWarp() {
  return (
    <div className="outpost-setup__warp" aria-hidden="true">
      {WARP_STREAKS.map((streak, index) => (
        <i
          key={index}
          style={{
            "--angle": `${streak.angle}deg`,
            "--delay": `${streak.delay}ms`,
            "--length": `${streak.length}px`,
            "--start": `${streak.start}px`,
          }}
        />
      ))}
    </div>
  );
}

function isEditingText() {
  const target = document.activeElement;
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
}
