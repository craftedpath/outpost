import { BrowserUseSettings } from "./BrowserUseSettings";
import { ComputerUseSettings } from "./ComputerUseSettings";
import { DictationSettings } from "./DictationSettings";
import { PROVIDER_SECTIONS, providerSectionId } from "./providerSections.js";
import { BrowserExtensionsSettings } from "./BrowserExtensionsSettings";
import {
  ArrowLeft,
  Bell,
  Brain,
  ChartBar,
  CaretDown,
  CaretRight,
  CheckCircle,
  CircleNotch,
  Cloud,
  Code,
  Cpu,
  Desktop,
  DeviceMobile,
  Globe,
  Key,
  Keyboard,
  MagnifyingGlass,
  Microphone,
  Palette,
  Plugs,
  ShieldCheck,
  UsersThree,
  X,
} from "@phosphor-icons/react";
import { AppHeader } from "./AppHeader";
import { MotionToggle } from "./Motion";
import { useEffect, useMemo, useState } from "react";
import { Button } from "./Button";
import { Field, Input } from "./Input";
import { MemoryEntries } from "./MemoryEntries";
import { RecordMemoryIndex } from "./RecordMemoryIndex";
import { CustomSelect } from "./CustomSelect";
import { PermissionsSettings } from "./PermissionsSettings";
import { CloudSettings } from "./CloudSettings";
import { SecretsSettings } from "./SecretsSettings";
import { MobileSettings } from "./MobileSettings";
import { filterShortcutGroups } from "./shortcutSearch";
import { ModelSettings } from "./ModelSettings";
import { SettingRow, SettingsGroupHeading, labelOnly } from "./SettingsLayout";
import { COMPLETION_SOUND_OPTIONS, normalizeCompletionSound } from "./completionSound";
import { ACCENT_COLORS, normalizeAccentColor } from "./accentColor";
import { codexSetupState } from "./codexSetup";
import { CodexSetupSteps } from "./CodexSetupSteps";
import { configure as configureBrowserProvider } from "./browserAiProviderClient.js";
import { AI_PROVIDERS, ANTIGRAVITY_PROVIDER, GROK_PROVIDER, providerDefinition } from "../electron/ai/provider-registry.mjs";
import { CLAUDE_CODE_LOGIN_COMMAND, CLAUDE_CODE_PROVIDER } from "../electron/ai/claude-code-provider.mjs";
import { browserUseConnected } from "../electron/computers/computer-driver.mjs";
import { CODE_SESSION_SCOPE_OPTIONS, normalizeCodeSessionScope } from "./codePane";
import { ProviderIcon } from "./ProviderIcon";
import { useProviderUsage } from "./useProviderUsage";
import { UsageMeterList } from "./UsageMeter";
import { codexUsageNote, planLabel, usageRows } from "./usageCheck";

const sectionGroups = [
  {
    id: "agent",
    label: "Agent",
    sections: [
      { id: "agents", label: "Agent", icon: UsersThree },
      { id: "memory", label: "Memory", icon: Brain },
    ],
  },
  {
    id: "models",
    label: "Models",
    sections: [
      { id: "providers", label: "Providers", icon: Plugs },
      { id: "models", label: "Models", icon: Cpu },
    ],
  },
  {
    id: "tools",
    label: "Tools",
    sections: [
      { id: "permissions", label: "Permissions", icon: ShieldCheck },
      { id: "secrets", label: "Secrets", icon: Key },
      { id: "browser", label: "Browser Use", icon: Globe },
      { id: "computer", label: "Computer Use", icon: Desktop },
      { id: "dictation", label: "Dictation", icon: Microphone },
      { id: "code", label: "Folders", icon: Code },
      { id: "cloud", label: "Cloud", icon: Cloud },
    ],
  },
  {
    id: "app",
    label: "App",
    sections: [
      { id: "appearance", label: "Appearance", icon: Palette },
      { id: "notifications", label: "Notifications", icon: Bell },
      { id: "mobile", label: "Mobile", icon: DeviceMobile },
      { id: "usage", label: "Usage", icon: ChartBar },
      { id: "shortcuts", label: "Keyboard Shortcuts", icon: Keyboard },
    ],
  },
];

const sections = sectionGroups.flatMap((group) => group.sections);

/** Pages opened from inside another section; the nav keeps their parent selected. */

const SETTINGS_SUBPAGES = {
  extensions: { parent: "browser", label: "Extensions" },
};

/** Old section ids that now live inside another section. */
const SETTINGS_SECTION_ALIASES = { search: "models" };

function resolveSettingsSection(requested) {
  const section = SETTINGS_SECTION_ALIASES[requested] || requested;
  return sections.some((item) => item.id === section) || SETTINGS_SUBPAGES[section] ? section : sections[0].id;
}

export function AppSettingsNav({ section, onSectionChange, onClose }) {
  const resolved = resolveSettingsSection(section);
  const activeSection = SETTINGS_SUBPAGES[resolved]?.parent || resolved;
  return (
    <div className="app-settings-nav">
      <button type="button" className="sidebar-rail app-settings-nav__back" onClick={onClose}>
        <ArrowLeft size={16} />
        <span>Back to app</span>
      </button>
      <nav aria-label="Settings sections">
        {sectionGroups.map((group) => (
          <section key={group.id} className="app-settings-nav__group" aria-labelledby={`settings-group-${group.id}`}>
            <h2 className="app-settings-nav__heading" id={`settings-group-${group.id}`}>{group.label}</h2>
            {group.sections.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                className={`sidebar-rail${activeSection === id ? " is-open" : ""}`}
                aria-current={activeSection === id ? "page" : undefined}
                onClick={() => onSectionChange(id)}
              >
                <Icon size={16} />
                <span>{label}</span>
              </button>
            ))}
          </section>
        ))}
      </nav>
    </div>
  );
}

function ToggleRow({ title, detail, enabled, disabled = false, onChange }) {
  return (
    <div className="app-setting-row">
      <span><strong>{title}</strong><small>{detail}</small></span>
      <MotionToggle className={`toggle${enabled ? " is-on" : ""}`} disabled={disabled} onClick={() => onChange(!enabled)} aria-label={`Toggle ${title}`} aria-pressed={enabled}><span /></MotionToggle>
    </div>
  );
}

/** One swatch per accent color; the selected swatch carries a ring in its own color. */
function AccentColorRow({ value, onChange }) {
  const selected = normalizeAccentColor(value);
  return (
    <div className="app-setting-row">
      <span><strong>Accent color</strong><small>Toggles, highlights, unread dots, and the agent strip</small></span>
      <div className="accent-color-picker" role="radiogroup" aria-label="Accent color">
        {ACCENT_COLORS.map((color) => (
          <button
            key={color.id}
            type="button"
            role="radio"
            aria-checked={color.id === selected}
            aria-label={color.label}
            title={color.label}
            className={`accent-color-picker__swatch${color.id === selected ? " is-selected" : ""}`}
            style={{ "--swatch": color.accent }}
            onClick={() => onChange(color.id)}
          />
        ))}
      </div>
    </div>
  );
}

const isMac = typeof navigator === "undefined" || /mac/i.test(navigator.userAgentData?.platform || navigator.platform || "");
const MOD = "mod";
const KEY_LABELS = isMac
  ? { mod: "⌘", shift: "⇧", enter: "↵", esc: "esc", click: "click" }
  : { mod: "Ctrl", shift: "Shift", enter: "Enter", esc: "Esc", click: "Click" };
const KEY_NAMES = { "↑": "Up arrow", "↓": "Down arrow", mod: isMac ? "Command" : "Control", shift: "Shift", enter: "Enter", esc: "Escape", click: "click" };

const shortcutGroups = [
  {
    id: "workspace",
    label: "Workspace",
    shortcuts: [
      { title: "Command palette", detail: "Search projects, databases, and schedules", keys: [MOD, "K"] },
      { title: "Previous thread", detail: "This folder first, then Needs you and Running", keys: [MOD, "↑"] },
      { title: "Next thread", detail: "This folder first, then Needs you and Running", keys: [MOD, "↓"] },
      { title: "Back", detail: "Previous chat, page, or settings section", keys: [MOD, "["] },
      { title: "Forward", keys: [MOD, "]"] },
      { title: "Close dialog or menu", keys: ["esc"] },
    ],
  },
  {
    id: "file",
    label: "File",
    shortcuts: [
      { title: "New chat", detail: "On Agent or in the open folder", keys: [MOD, "N"] },
      { title: "New project", keys: [MOD, "shift", "N"] },
      { title: "New to-do", keys: [MOD, "shift", "T"] },
      { title: "Open folder", detail: "Start threads in a codebase", keys: [MOD, "O"] },
      { title: "Export chat as Markdown", keys: [MOD, "shift", "S"] },
      { title: "Find in conversation", detail: "Search the complete conversation history", keys: [MOD, "shift", "F"] },
      { title: "Mark thread as done", detail: "Opens the next thread; Undo in the toast", keys: [MOD, "shift", "D"], alternateKeys: [MOD, "shift", "A"] },
    ],
  },
  {
    id: "composer",
    label: "Composer",
    shortcuts: [
      { title: "Send message", keys: ["enter"] },
      { title: "Steer or queue while a run works", detail: "The opposite of Enter, which Settings > Models sets", keys: [MOD, "enter"] },
      { title: "New line", keys: ["shift", "enter"] },
      { title: "Send a numbered reply", detail: "1 to 4, when Outpost offers replies and the composer is empty", keys: ["1"] },
    ],
  },
  {
    id: "code",
    label: "Folders",
    shortcuts: [
      { title: "Toggle browser", keys: [MOD, "B"] },
      { title: "Toggle terminal", keys: [MOD, "T"] },
      { title: "Toggle files", keys: [MOD, "F"] },
      { title: "Commit and push", keys: [MOD, "P"] },
      { title: "Save open file", keys: [MOD, "S"] },
      { title: "Annotate page element", keys: [MOD, "shift", "C"], alternateKeys: [MOD, "."] },
    ],
  },
  {
    id: "annotation",
    label: "Annotation",
    shortcuts: [
      { title: "Send comments", keys: ["enter"] },
      { title: "Queue comment", detail: "Add another without sending", keys: [MOD, "enter"] },
      { title: "Open Terminal link externally", detail: "A plain click opens it in the Browser tab", keys: [MOD, "click"] },
    ],
  },
  {
    id: "document",
    label: "Document",
    shortcuts: [
      { title: "Save document", detail: "Markdown documents and the Changes editor", keys: [MOD, "S"] },
    ],
  },
];

function ShortcutKeys({ keys }) {
  return (
    <span className="shortcut-keys" aria-label={keys.map((key) => KEY_NAMES[key] || key).join(" + ")}>
      {keys.map((key) => <kbd key={key}>{KEY_LABELS[key] || key}</kbd>)}
    </span>
  );
}

function ShortcutRow({ title, detail, keys, alternateKeys }) {
  return (
    <div className="shortcut-row">
      <span className="shortcut-row__copy">
        <strong>{title}</strong>
        {detail ? <small>{detail}</small> : null}
      </span>
      <span className="shortcut-row__keys">
        <ShortcutKeys keys={keys} />
        {alternateKeys ? <><small>or</small><ShortcutKeys keys={alternateKeys} /></> : null}
      </span>
    </div>
  );
}

function KeyboardShortcutsSettings() {
  const [query, setQuery] = useState("");
  const groups = useMemo(() => filterShortcutGroups(shortcutGroups, query, KEY_NAMES), [query]);
  return (
    <>
      <header><h1>Keyboard Shortcuts</h1><p>Every keyboard shortcut in Outpost, grouped by where it works.</p></header>
      <label className="shortcut-search">
        <MagnifyingGlass size={16} />
        <Input kind="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search shortcuts" aria-label="Search shortcuts" autoComplete="off" />
      </label>
      {groups.length ? (
        <div className="shortcut-catalog">
          {groups.map((group) => (
            <section key={group.id} className="shortcut-group" aria-labelledby={`shortcut-group-${group.id}`}>
              <SettingsGroupHeading id={`shortcut-group-${group.id}`}>{group.label}</SettingsGroupHeading>
              <div className="shortcut-group__rows">
                {group.shortcuts.map((item) => <ShortcutRow key={item.title} {...item} />)}
              </div>
            </section>
          ))}
        </div>
      ) : <p className="shortcut-empty" role="status">No shortcuts match “{query.trim()}”.</p>}
    </>
  );
}

const CLAUDE_CODE_LOGOUT_COMMAND = "claude auth logout";
function providerStatusLabel({ isConnected, isInUse }) {
  if (isInUse) return "In use";
  if (isConnected) return "Connected";
  return "Not connected";
}

function ProviderStatus({ isConnected, isInUse = false, label }) {
  return (
    <span className={`ai-provider-account__status${isConnected ? " is-connected" : ""}${isInUse ? " is-active" : ""}`}>
      {isConnected && <CheckCircle size={14} weight="fill" />}
      {label}
    </span>
  );
}

/**
 * Every provider is a closed row until opened, and stays open while a
 * connection is pending or has an error so the result stays visible.
 */
function ProviderAccordion({ id, label, description, status, isActive = false, forceOpen = false, open, onToggle, children }) {
  const expanded = open || forceOpen;
  const bodyId = `ai-provider-body-${id}`;
  return (
    <article className={`ai-provider-account${isActive ? " is-active" : ""}${expanded ? " is-open" : ""}`} role="listitem">
      <button type="button" className="ai-provider-account__head" aria-expanded={expanded} aria-controls={bodyId} onClick={onToggle}>
        <span className="ai-provider-account__identity">
          <span className="ai-provider-account__icon" aria-hidden="true"><ProviderIcon providerId={id} fallback={<Cpu size={18} />} /></span>
          <span>
            <strong>{label}</strong>
            <small>{description}</small>
          </span>
        </span>
        {status}
        <CaretDown size={14} className="ai-provider-account__caret" aria-hidden="true" />
      </button>
      {expanded && <div className="ai-provider-account__body" id={bodyId}>{children}</div>}
    </article>
  );
}

function AiProviderAccount({
  provider,
  isConnected,
  isInUse,
  actionPending,
  aiConfigState,
  savedKeyMask,
  codex = null,
  onConnect,
  onSignOut,
}) {
  const [apiKey, setApiKey] = useState("");
  const [useKey, setUseKey] = useState(false);
  const grok = provider.value === GROK_PROVIDER.value;
  const keyForm = provider.requiresApiKey || (grok && useKey);
  function switchLogin() {
    setApiKey("");
    setUseKey(current => !current);
  }
  function cancelLogin() {
    if (window.outpost) return window.outpost.configureAiProvider({ providerId: provider.value, action: "cancel" });
    return configureBrowserProvider(provider.value, "", { action: "cancel", makeDefault: false });
  }
  const [open, setOpen] = useState(false);
  const showError = Boolean(aiConfigState.error && aiConfigState.providerId === provider.value);
  const signingOut = actionPending && aiConfigState.action === "signing-out";
  const pendingLabel = signingOut
    ? "Disconnecting…"
    : actionPending && provider.requiresConnection
      ? provider.connectionPendingLabel || "Signing in…"
      : actionPending
        ? "Verifying…"
        : "";

  async function submit(event) {
    const result = await onConnect(event, {
      makeDefault: false,
      providerId: provider.value,
      apiKey,
    });
    if (result) { setApiKey(""); setUseKey(false); }
  }

  async function disconnect() {
    const result = await onSignOut(provider.value);
    if (result) {
      setApiKey("");
      setOpen(false);
    }
  }

  // A second ChatGPT account on another plan gets other models, so the row names the one in use.
  const codexPlan = planLabel(provider.value, codex);
  const codexAccount = isConnected ? [codex?.email, codexPlan && `${codexPlan} plan`].filter(Boolean).join(" · ") : "";
  const codexUpdate = codex ? cliUpdateLine(codex.update, "Codex") : "";

  const disconnectButton = (
    <Button variant="text" type="button" className="ai-provider-connection__sign-out" onClick={disconnect} disabled={aiConfigState.saving}>Disconnect</Button>
  );

  return (
    <ProviderAccordion
      id={provider.value}
      label={provider.label}
      description={provider.value === "openai-codex" ? codexAccount || "Sign in with ChatGPT" : provider.description}
      status={<ProviderStatus isConnected={isConnected} isInUse={isInUse} label={providerStatusLabel({ isConnected, isInUse })} />}
      isActive={isInUse}
      forceOpen={actionPending || showError}
      open={open}
      onToggle={() => setOpen((current) => !current)}
    >
      {provider.requiresConnection && !keyForm && (isConnected || actionPending ? (
        <form className="ai-provider-connection" onSubmit={submit}>
          <span className={`ai-provider-connection__status${actionPending ? " is-pending" : ""}`} role="status" aria-live="polite" aria-atomic="true">
            {actionPending && <CircleNotch size={16} className="is-spinning" />}
            <strong>{pendingLabel || provider.connectionReadyLabel || "Account connected"}</strong>
          </span>
          {isConnected && !actionPending && (
            <span className="ai-provider-connection__actions">
              <Button variant="text" type="submit" disabled={aiConfigState.saving}>Reconnect</Button>
              {disconnectButton}
            </span>
          )}
          {grok && actionPending && !signingOut && <Button type="button" variant="text" onClick={cancelLogin}>Cancel</Button>}
          {codex && isConnected && !actionPending && (
            <small className="ai-provider-form__hint">OpenAI decides which models each ChatGPT plan gets. New ones appear in the model menu on their own.{codexUpdate && ` ${codexUpdate} Outpost keeps Codex current with its own updater.`}</small>
          )}
          {showError && <p role="alert">{aiConfigState.error}</p>}
        </form>
      ) : (
        <form className="ai-provider-form" onSubmit={submit}>
          <small className="ai-provider-form__hint">{provider.connectionHint || `Opens ${provider.label} sign-in.`}</small>
          <Button variant="primary" type="submit" disabled={aiConfigState.saving}>{provider.connectionLabel}</Button>
          {showError && <p role="alert">{aiConfigState.error}</p>}
        </form>
      ))}

      {grok && !actionPending && (
        <Button type="button" variant="text" onClick={switchLogin}>{useKey ? "Use browser sign-in" : "Use API key"}</Button>
      )}
      {keyForm && (
        <form className="ai-provider-form" onSubmit={submit}>
          <Field label="API key">
            <Input kind="short" type="password" mono value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder={isConnected ? savedKeyMask : provider.apiKeyPlaceholder} autoComplete="off" autoFocus={!isConnected} disabled={signingOut} />
          </Field>
          <Button variant="primary" type="submit" disabled={aiConfigState.saving || (!apiKey.trim() && (grok || !isConnected))}>
            {actionPending && !signingOut ? "Verifying…" : isConnected ? "Update key" : "Connect"}
          </Button>
          {isConnected && (signingOut ? <small role="status">Disconnecting…</small> : disconnectButton)}
          {showError && <p role="alert">{aiConfigState.error}</p>}
        </form>
      )}
    </ProviderAccordion>
  );
}

function AntigravityAccount({ status, isInUse, aiConfigState, onConnect, onSignOut }) {
  const provider = ANTIGRAVITY_PROVIDER;
  const pending = aiConfigState.saving && aiConfigState.providerId === provider.value;
  const error = (aiConfigState.providerId === provider.value ? aiConfigState.error : "") || status.error;
  const install = !status.installed && status.canInstall;
  const label = status.signedIn ? providerStatusLabel({ isConnected: true, isInUse }) : "Not installed";
  const actionLabel = status.signedIn ? "Reconnect" : install ? "Install and sign in" : "Sign in";
  const canConnect = status.installed || status.canInstall;
  const pendingLabel = aiConfigState.action === "signing-out" ? "Signing out…" : install ? "Preparing Antigravity…" : provider.connectionPendingLabel;
  const connect = (event) => onConnect(event, { providerId: provider.value, makeDefault: false, apiKey: "" });
  const [code, setCode] = useState("");
  const [codeState, setCodeState] = useState({ sending: false, sent: false, error: "" });
  const awaitingCode = pending && aiConfigState.action === "connecting" && !install && Boolean(window.outpost?.configureAiProvider);
  useEffect(() => {
    if (pending) return;
    setCode("");
    setCodeState({ sending: false, sent: false, error: "" });
  }, [pending]);
  // AGY signs in the way it does over SSH: Google's page shows a code, and the user pastes it here.
  async function sendCode(event) {
    event.preventDefault();
    const value = code.trim();
    if (!value) return;
    setCodeState({ sending: true, sent: false, error: "" });
    try {
      await window.outpost.configureAiProvider({ providerId: provider.value, action: "code", code: value });
      setCodeState({ sending: false, sent: true, error: "" });
    } catch (error) {
      setCodeState({ sending: false, sent: false, error: String(error?.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, "") });
    }
  }
  // Signed out, the row's status slot is the sign-in action itself.
  if (canConnect && !status.signedIn && !pending) {
    return (
      <article className="ai-provider-account ai-provider-account--antigravity" role="listitem">
        <form className="ai-provider-account__head ai-provider-account__head--static" onSubmit={connect}>
          <span className="ai-provider-account__identity">
            <span className="ai-provider-account__icon" aria-hidden="true"><ProviderIcon providerId={provider.value} /></span>
            <span>
              <strong>{provider.label}</strong>
              <small>{status.version ? `Antigravity CLI ${status.version}` : provider.description}</small>
            </span>
          </span>
          <Button type="submit" variant="secondary" size="sm" aria-label={`${actionLabel} to ${provider.label}`}disabled={aiConfigState.saving}>{actionLabel}</Button>
        </form>
        {error && <div className="ai-provider-account__body"><div className="ai-provider-form"><p role="alert">{error}</p></div></div>}
      </article>
    );
  }
  return (
    <article className="ai-provider-account ai-provider-account--antigravity" role="listitem">
      <div className="ai-provider-account__head ai-provider-account__head--static">
        <span className="ai-provider-account__identity">
          <span className="ai-provider-account__icon" aria-hidden="true"><ProviderIcon providerId={provider.value} /></span>
          <span>
            <strong>{provider.label}</strong>
            <small>{status.version ? `Antigravity CLI ${status.version}` : provider.description}</small>
          </span>
        </span>
        <ProviderStatus isConnected={Boolean(status.signedIn)} isInUse={isInUse} label={label} />
      </div>
      <div className="ai-provider-account__body">
        {awaitingCode && (
          <form className="ai-provider-form" onSubmit={sendCode}>
            <small className="ai-provider-form__hint">Sign in with Google in the page Outpost opened. Google then shows a code. Paste it here.</small>
            <Field label="Code from Google">
              <Input kind="short" mono value={code} onChange={(event) => setCode(event.target.value)} placeholder="Paste the code" autoComplete="off" autoFocus disabled={codeState.sending || codeState.sent} />
            </Field>
            <Button type="submit" variant="primary" disabled={!code.trim() || codeState.sending || codeState.sent}>{codeState.sent ? "Checking the code…" : "Finish sign-in"}</Button>
            {codeState.error && <p role="alert">{codeState.error}</p>}
          </form>
        )}
        <form className="ai-provider-form" onSubmit={connect}>
          {canConnect ? (
            <span className="ai-provider-connection__actions">
              <Button type="submit" variant={status.signedIn ? "secondary" : "primary"} disabled={aiConfigState.saving}>{pending ? pendingLabel : actionLabel}</Button>
              {pending && aiConfigState.action === "connecting" && window.outpost?.configureAiProvider && (
                <Button type="button" variant="text" onClick={() => window.outpost.configureAiProvider({ providerId: provider.value, action: "cancel" })}>Cancel</Button>
              )}
              {status.signedIn && !pending && <Button type="button" variant="text" disabled={aiConfigState.saving} onClick={() => onSignOut(provider.value)}>Disconnect</Button>}
            </span>
          ) : <a href="https://antigravity.google/docs/install?tab=cli" target="_blank" rel="noreferrer">Install the Antigravity CLI</a>}
          {error && <p role="alert">{error}</p>}
        </form>
      </div>
    </article>
  );
}

/**
 * Claude Code signs in only through Anthropic's own `claude auth login`, so this
 * card reports the installed program's status and never collects a credential.
 */
function cliUpdateLine(update, label) {
  if (!update) return "";
  if (update.updating) return `Updating ${label}…`;
  if (update.error) return `Update check failed: ${update.error}`;
  if (!update.checkedAt) return "";
  const when = new Date(update.checkedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return update.updated
    ? `${label} was updated from ${update.fromVersion} to ${update.toVersion} at ${when}.`
    : `${label} ${update.toVersion} is up to date, checked at ${when}.`;
}

function ClaudeCodeAccount({ status = {}, refreshing = false, updating = false, onRefresh, onUpdate }) {
  const [open, setOpen] = useState(false);
  const ready = Boolean(status.installed && status.signedIn);
  const updateLine = status.installed ? cliUpdateLine(status.update, "Claude Code") : "";
  const busyUpdating = updating || Boolean(status.update?.updating);
  const label = ready ? "Connected" : status.installed ? "Not signed in" : "Not installed";
  const hint = ready
    ? `Claude Code ${status.version || ""} is signed in${status.authMethod === "claude.ai" ? " with your Claude account" : ""}. Pick it in the composer model menu. Usage counts against your own Anthropic account. To disconnect, run ${CLAUDE_CODE_LOGOUT_COMMAND} in Terminal.`
    : status.installed
      ? `Run ${CLAUDE_CODE_LOGIN_COMMAND} in Terminal to sign in with your own Claude account, then check again.`
      : `Install Claude Code, run ${CLAUDE_CODE_LOGIN_COMMAND} in Terminal, then check again.`;
  return (
    <ProviderAccordion
      id={CLAUDE_CODE_PROVIDER.value}
      label={CLAUDE_CODE_PROVIDER.label}
      description={CLAUDE_CODE_PROVIDER.description}
      status={<ProviderStatus isConnected={ready} label={label} />}
      open={open}
      onToggle={() => setOpen((current) => !current)}
    >
      <div className="ai-provider-form">
        <small className="ai-provider-form__hint">{hint}</small>
        {updateLine && <small className="ai-provider-form__hint" role="status">{updateLine} Outpost keeps Claude Code current with its own updater.</small>}
        <span className="ai-provider-connection__actions">
          <Button type="button" onClick={onRefresh} disabled={refreshing}>{refreshing ? "Checking…" : "Check again"}</Button>
          {status.installed && <Button type="button" onClick={onUpdate} disabled={busyUpdating}>{busyUpdating ? "Updating…" : "Update now"}</Button>}
        </span>
      </div>
    </ProviderAccordion>
  );
}

const usagePeriods = [
  { value: "today", label: "Today" },
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "custom", label: "Custom" },
];

function compactNumber(value) {
  return new Intl.NumberFormat("en-US", { notation: Number(value) >= 10_000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(Number(value || 0));
}

function currency(value) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: Number(value) < 1 ? 4 : 2, maximumFractionDigits: Number(value) < 1 ? 4 : 2 }).format(Number(value || 0));
}

function formatUsageDay(value) {
  const date = new Date(`${value}T00:00:00`);
  if (!Number.isFinite(date.getTime())) return value;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

const usageSources = [
  { value: "grok-build", label: "Grok Build", description: "Plan usage" },
  { value: "google-antigravity", label: "Antigravity", description: "Google account quota" },
  { value: "claude-code", label: "Claude Code", description: "Claude plan limits" },
  { value: "openai-codex", label: "Codex", description: "ChatGPT account usage" },
  { value: "openrouter", label: "OpenRouter", description: "Credit spend" },
  { value: "fireworks", label: "Fireworks", description: "Serverless billing" },
];

function optionalCurrency(value) {
  return value == null ? "—" : currency(value);
}

/** Bars scaled to the largest entry, for breakdowns that have no hard limit. */
function relativeRows(items, { id, name, amount, value, note = () => "" }) {
  const peak = Math.max(0, ...items.map((item) => Number(amount(item) || 0)));
  return items.map((item) => ({
    id: id(item),
    name: name(item),
    value: value(item),
    note: note(item),
    percent: peak > 0 ? Math.round((Number(amount(item) || 0) / peak) * 100) : 0,
    tone: "relative",
  }));
}

export function AppSettingsPane({
  onOpenInBrowser,
  section,
  onSectionChange,
  onClose,
  sidebarToggle = null,
  workspaceConnected = true,
  connection,
  configState,
  onConnect,
  onDisconnect,
  preferences,
  onPreferenceChange,
  mcpServers = [],
  aiConnection,
  aiProviderDraft,
  aiApiKey,
  aiConfigState,
  onAiProviderChange,
  onAiApiKeyChange,
  onAiConnect,
  onAiSignOut,
  onAiModelChange,
  onAiRefreshProviders,
  onUpdateClaudeCode,
  fireworksUsagePeriod,
  onFireworksUsagePeriodChange,
  fireworksUsageDates,
  onFireworksUsageDatesChange,
  fireworksUsageState,
  onRefreshFireworksUsage,
  usageSource,
  onUsageSourceChange,
  codexUsageState,
  onRefreshCodexUsage,
  openRouterUsageState,
  onRefreshOpenRouterUsage,
  claudeCodeUsageState,
  onRefreshClaudeCodeUsage,
}) {
  const draftProvider = providerDefinition(aiProviderDraft);
  const modelGroups = aiConnection.providerGroups?.length
    ? aiConnection.providerGroups
    : [{ id: aiConnection.providerId, label: draftProvider.label, models: aiConnection.models || [] }];
  const savedProviderIds = new Set(aiConnection.savedProviderIds || []);
  const fireworksConnected = savedProviderIds.has("fireworks");
  const openRouterConnected = savedProviderIds.has("openrouter");
  const claudeCodeReady = Boolean(aiConnection.claudeCode?.installed && aiConnection.claudeCode?.signedIn);
  const [claudeCodeChecking, setClaudeCodeChecking] = useState(false);
  const [claudeCodeUpdating, setClaudeCodeUpdating] = useState(false);

  async function updateClaudeCode() {
    setClaudeCodeUpdating(true);
    try {
      await onUpdateClaudeCode?.();
    } finally {
      setClaudeCodeUpdating(false);
    }
  }

  async function checkClaudeCode() {
    setClaudeCodeChecking(true);
    try {
      await onAiRefreshProviders?.();
    } finally {
      setClaudeCodeChecking(false);
    }
  }
  const activeSection = resolveSettingsSection(section);
  const grokReady = savedProviderIds.has("grok-build");
  const grokUsage = useProviderUsage("grok-build", {
    available: grokReady && activeSection === "usage" && usageSource === "grok-build",
  });
  const antigravityReady = savedProviderIds.has("google-antigravity");
  const agyUsage = useProviderUsage("google-antigravity", {
    available: antigravityReady && activeSection === "usage" && usageSource === "google-antigravity",
  });
  const subpage = SETTINGS_SUBPAGES[activeSection] || null;
  const parentSection = subpage ? sections.find((item) => item.id === subpage.parent) : null;

  useEffect(() => {
    function handleKeyDown(event) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  return (
    <>
      <AppHeader className="workspace-header">
        {sidebarToggle}
        {subpage ? (
          <nav className="workspace-header__identity workspace-provider-crumb settings-crumb" aria-label="Breadcrumb">
            <span className="settings-crumb__root">Settings</span>
            <CaretRight size={12} className="workspace-provider-crumb__sep" aria-hidden="true" />
            <button type="button" className="workspace-provider-crumb__parent" onClick={() => onSectionChange(subpage.parent)}>{parentSection?.label}</button>
            <CaretRight size={12} className="workspace-provider-crumb__sep" aria-hidden="true" />
            <strong aria-current="page">{subpage.label}</strong>
          </nav>
        ) : (
          <div className="workspace-header__identity">
            <strong>Settings</strong>
          </div>
        )}
        <div className="workspace-header__actions">
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close settings"><X size={18} /></button>
        </div>
      </AppHeader>
      <main className="app-settings-content">
        {activeSection === "agents" && <>
          <header><h1>Agent</h1><p>Outpost is one agent. It works the Todos and Projects you hand it, asks when a decision would change the work, and stops for approval before external side effects.</p></header>
        </>}

        {activeSection === "memory" && <>
          <header><h1>Memory</h1><p>What Outpost remembers across chats. Outpost keeps this itself, so tell it in chat to remember or forget something. Open an entry here to correct or archive it.</p></header>
          <section className="app-settings-section" aria-labelledby="memory-general">
            <SettingsGroupHeading id="memory-general">General</SettingsGroupHeading>
            <MemoryEntries connected={workspaceConnected} />
          </section>
          <section className="app-settings-section" aria-labelledby="memory-projects">
            <SettingsGroupHeading id="memory-projects">Project memory</SettingsGroupHeading>
            <RecordMemoryIndex connected={workspaceConnected} />
          </section>
        </>}

        {activeSection === "providers" && <>
          <header><h1>Providers</h1><p>Connect the accounts Outpost can run on. Pick Agent and folder defaults in Models after an account is connected.</p></header>
          <div className="ai-provider-board">
            {PROVIDER_SECTIONS.map((providerSection) => (
              <section key={providerSection.id} className="ai-provider-section" aria-labelledby={`ai-provider-section-${providerSection.id}`}>
                <SettingsGroupHeading id={`ai-provider-section-${providerSection.id}`}>{providerSection.label}</SettingsGroupHeading>
                <div className="ai-provider-list" role="list" aria-label={providerSection.label}>
                  {providerSection.id === "subscriptions" && <ClaudeCodeAccount status={aiConnection.claudeCode} refreshing={claudeCodeChecking} updating={claudeCodeUpdating} onRefresh={checkClaudeCode} onUpdate={updateClaudeCode} />}
                  {providerSection.id === "subscriptions" && aiConnection.antigravity && (
                    <AntigravityAccount status={aiConnection.antigravity} isInUse={aiConnection.providerId === ANTIGRAVITY_PROVIDER.value} aiConfigState={aiConfigState} onConnect={onAiConnect} onSignOut={onAiSignOut} />
                  )}
                  {AI_PROVIDERS.filter((provider) => provider.value !== "orbit" && providerSectionId(provider) === providerSection.id).map((provider) => {
                    const isConnected = savedProviderIds.has(provider.value) || (aiConnection.providerId === provider.value && aiConnection.configured);
                    return (
                      <AiProviderAccount
                        key={provider.value}
                        provider={provider === GROK_PROVIDER && aiConnection.grok?.error ? { ...provider, description: aiConnection.grok.error } : provider}
                        isConnected={isConnected}
                        isInUse={aiConnection.providerId === provider.value}
                        actionPending={aiConfigState.saving && aiConfigState.providerId === provider.value}
                        aiConfigState={aiConfigState}
                        savedKeyMask={aiConnection.savedApiKeyMasks?.[provider.value] || "Saved API key"}
                        codex={provider.value === "openai-codex" ? aiConnection.codex : null}
                        onConnect={onAiConnect}
                        onSignOut={onAiSignOut}
                      />
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </>}

        {activeSection === "models" && (
          <ModelSettings
            aiConnection={aiConnection}
            modelGroups={modelGroups}
            preferences={preferences}
            onPreferenceChange={onPreferenceChange}
            onAgentModelChange={onAiModelChange}
            saving={aiConfigState.saving}
            error={aiConfigState.error}
            onOpenProviders={() => onSectionChange("providers")}
          />
        )}

        {activeSection === "secrets" && <SecretsSettings />}

        {activeSection === "cloud" && <CloudSettings />}

        {activeSection === "permissions" && <PermissionsSettings preferences={preferences} onPreferenceChange={onPreferenceChange} mcpServers={mcpServers} aiConnection={aiConnection} />}

        {activeSection === "browser" && (
          <BrowserUseSettings
            enabled={browserUseConnected(connection)}
            saving={configState.saving}
            error={configState.error}
            onToggle={(enabled) => (enabled ? onConnect() : onDisconnect())}
            searchEngine={preferences.browserSearchEngine}
            onSearchEngineChange={(value) => onPreferenceChange("browserSearchEngine", value)}
            onOpenExtensions={() => onSectionChange("extensions")}
          />
        )}

        {activeSection === "computer" && <ComputerUseSettings onOpenPermissions={() => onSectionChange("permissions")} />}

        {activeSection === "dictation" && <DictationSettings />}

        {activeSection === "extensions" && <BrowserExtensionsSettings onOpenInBrowser={onOpenInBrowser} />}

        {activeSection === "code" && <>
          <header><h1>Folders</h1><p>Keep Browser and Terminal with each thread, or leave one open for the whole folder.</p></header>
          <section className="app-settings-section app-settings-section--rows-only">
            <SettingRow title="Browser and Terminal" detail="Each thread gets its own, or the whole folder shares one.">
              <CustomSelect
                label="Browser and Terminal"
                variant="plain"
                value={normalizeCodeSessionScope(preferences.codeSessionScope)}
                options={labelOnly(CODE_SESSION_SCOPE_OPTIONS)}
                onChange={(value) => onPreferenceChange("codeSessionScope", value)}
              />
            </SettingRow>
          </section>
        </>}

        {activeSection === "appearance" && <>
          <header><h1>Appearance</h1><p>Choose the color Outpost uses to mark what is on, selected, or new.</p></header>
          <section className="app-settings-section app-settings-section--rows-only">
            <AccentColorRow value={preferences.accentColor} onChange={(value) => onPreferenceChange("accentColor", value)} />
          </section>
        </>}

        {activeSection === "notifications" && <>
          <header><h1>Notifications</h1><p>Decide which Outpost events should ask for your attention.</p></header>
          <section className="app-settings-section app-settings-section--rows-only">
            <ToggleRow title="Completed work" detail="Notify when Outpost finishes a run" enabled={preferences.notifyCompleted} onChange={(value) => onPreferenceChange("notifyCompleted", value)} />
            <ToggleRow title="Play sound on completion" detail="Play a sound when a run finishes" enabled={preferences.playCompletionSound} onChange={(value) => onPreferenceChange("playCompletionSound", value)} />
            {preferences.playCompletionSound && <SettingRow title="Sound" detail="Plays when a run finishes." className="completion-sound-row">
              <CustomSelect
                label="Sound"
                variant="plain"
                value={normalizeCompletionSound(preferences.completionSound)}
                options={COMPLETION_SOUND_OPTIONS}
                onChange={(value) => onPreferenceChange("completionSound", value)}
              />
              <Button variant="secondary" size="sm" onClick={() => window.outpost?.playCompletionSound?.(normalizeCompletionSound(preferences.completionSound))?.catch?.(() => {})}>Preview</Button>
            </SettingRow>}
            <ToggleRow title="Needs input" detail="Notify when work fails, is blocked, or requires approval" enabled={preferences.notifyNeedsInput} onChange={(value) => onPreferenceChange("notifyNeedsInput", value)} />
            <ToggleRow title="Routine updates" detail="Notify when a scheduled routine leaves a report" enabled={preferences.notifyRoutines} onChange={(value) => onPreferenceChange("notifyRoutines", value)} />
          </section>
        </>}

        {activeSection === "usage" && <>
          <header><h1>Usage</h1><p>Check account limits, credit spend, and billing by provider.</p></header>
          <section className="usage-settings">
            <div className="app-settings-section--rows-only">
              <SettingRow title="Source" detail="Which account's usage to show.">
                <CustomSelect label="Source" variant="plain" value={usageSource} options={labelOnly(usageSources)} onChange={onUsageSourceChange} />
              </SettingRow>
            </div>
            {usageSource === "grok-build" && (
              <div className="usage-panel" aria-label="Grok Build usage">
                <div className="usage-panel__heading"><span><strong>Grok Build</strong><small>Current billing period</small></span><Button variant="text" disabled={!grokReady || grokUsage.loading} onClick={() => grokUsage.refresh({ force: true })}>{grokUsage.loading ? "Loading…" : "Refresh"}</Button></div>
                {!grokReady && <p className="usage-panel__empty">Connect Grok Build in Providers to see usage.</p>}
                {grokUsage.error && <p role="alert">{grokUsage.error}</p>}
                {grokUsage.summary && <UsageMeterList rows={grokUsage.summary.rows} />}
              </div>
            )}
            {usageSource === "google-antigravity" && (
              <div className="usage-panel" aria-label="Antigravity quota">
                <div className="usage-panel__heading"><span><strong>Antigravity</strong><small>Google account quota</small></span><Button variant="text" disabled={!antigravityReady || agyUsage.loading} onClick={() => agyUsage.refresh({ force: true })}>{agyUsage.loading ? "Loading…" : "Refresh"}</Button></div>
                {!antigravityReady && <p className="usage-panel__empty">Sign in to Antigravity in Providers to check quota.</p>}
                {agyUsage.error && <p role="alert">{agyUsage.error}</p>}
                {agyUsage.summary && <UsageMeterList rows={agyUsage.summary.rows} />}
              </div>
            )}
            {usageSource === "fireworks" && (
              <div className="usage-panel" aria-labelledby="fireworks-usage-title">
                <div className="usage-panel__heading"><span><strong id="fireworks-usage-title">Fireworks</strong><small>Account-wide serverless usage</small></span><Button variant="text" onClick={onRefreshFireworksUsage} disabled={!fireworksConnected || fireworksUsageState.loading}>{fireworksUsageState.loading ? "Loading…" : "Refresh"}</Button></div>
                {!fireworksConnected ? <p className="usage-panel__empty">Connect Fireworks in Providers to load serverless usage.</p> : <>
                  <div className="usage-panel__periods" aria-label="Usage period">
                    {usagePeriods.map((period) => <button key={period.value} className={fireworksUsagePeriod === period.value ? "is-selected" : ""} onClick={() => onFireworksUsagePeriodChange(period.value)}>{period.label}</button>)}
                  </div>
                  {fireworksUsagePeriod === "custom" && <div className="usage-panel__dates"><Field label="From"><Input kind="date" value={fireworksUsageDates.start} onChange={(event) => onFireworksUsageDatesChange({ ...fireworksUsageDates, start: event.target.value })} /></Field><Field label="Through"><Input kind="date" value={fireworksUsageDates.end} onChange={(event) => onFireworksUsageDatesChange({ ...fireworksUsageDates, end: event.target.value })} /></Field></div>}
                  {fireworksUsageState.error ? <div className="usage-panel__error"><p role="alert">{fireworksUsageState.error}</p><Button variant="text" onClick={onRefreshFireworksUsage}>Try again</Button></div> : fireworksUsageState.data && <>
                    <div className="usage-panel__totals">
                      <span><small>Input tokens</small><strong>{compactNumber(fireworksUsageState.data.promptTokens)}</strong></span>
                      <span><small>Output tokens</small><strong>{compactNumber(fireworksUsageState.data.completionTokens)}</strong></span>
                      <span><small>{fireworksUsageState.data.costUsd == null ? "Total tokens" : "Billed cost"}</small><strong>{fireworksUsageState.data.costUsd == null ? compactNumber(fireworksUsageState.data.totalTokens) : currency(fireworksUsageState.data.costUsd)}</strong></span>
                    </div>
                    {fireworksUsageState.data.models.length > 0 && <>
                      <SettingsGroupHeading>Top models</SettingsGroupHeading>
                      <UsageMeterList compact rows={relativeRows(fireworksUsageState.data.models.slice(0, 5), { id: (model) => model.model, name: (model) => model.label, amount: (model) => model.totalTokens, value: (model) => (model.costUsd == null ? `${compactNumber(model.totalTokens)} tokens` : currency(model.costUsd)), note: (model) => `${compactNumber(model.promptTokens)} in · ${compactNumber(model.completionTokens)} out` })} />
                    </>}
                  </>}
                </>}
              </div>
            )}
            {usageSource === "claude-code" && (
              <div className="usage-panel" aria-labelledby="claude-code-usage-title">
                <div className="usage-panel__heading"><span><strong id="claude-code-usage-title">Claude Code</strong><small>{claudeCodeUsageState.data?.subscriptionType ? `Claude ${planLabel("claude-code", claudeCodeUsageState.data)} plan limits` : "Claude plan limits"}</small></span><Button variant="text" onClick={onRefreshClaudeCodeUsage} disabled={!claudeCodeReady || claudeCodeUsageState.loading}>{claudeCodeUsageState.loading ? "Loading…" : "Refresh"}</Button></div>
                {!claudeCodeReady ? <p className="usage-panel__empty">Install Claude Code and sign in with <code>claude auth login</code> to see plan limits.</p> : claudeCodeUsageState.error ? <div className="usage-panel__error"><p role="alert">{claudeCodeUsageState.error}</p><Button variant="text" onClick={onRefreshClaudeCodeUsage}>Try again</Button></div> : claudeCodeUsageState.data && <>
                  {!claudeCodeUsageState.data.rateLimitsAvailable
                    ? <p className="usage-panel__empty">Claude Code is signed in with an API key or cloud provider, so there are no plan limits to show.</p>
                    : <UsageMeterList rows={usageRows("claude-code", claudeCodeUsageState.data)} />}
                </>}
              </div>
            )}
            {usageSource === "openrouter" && (
              <div className="usage-panel" aria-labelledby="openrouter-usage-title">
                <div className="usage-panel__heading"><span><strong id="openrouter-usage-title">OpenRouter</strong><small>{openRouterUsageState.data?.label ? `Credit spend on ${openRouterUsageState.data.label}` : "Credit spend on the saved key"}</small></span><Button variant="text" onClick={onRefreshOpenRouterUsage} disabled={!openRouterConnected || openRouterUsageState.loading}>{openRouterUsageState.loading ? "Loading…" : "Refresh"}</Button></div>
                {!openRouterConnected ? <p className="usage-panel__empty">Connect OpenRouter in Providers to load credit spend.</p> : openRouterUsageState.error ? <div className="usage-panel__error"><p role="alert">{openRouterUsageState.error}</p><Button variant="text" onClick={onRefreshOpenRouterUsage}>Try again</Button></div> : openRouterUsageState.data && <>
                  <div className="usage-panel__totals">
                    <span><small>Today (UTC)</small><strong>{optionalCurrency(openRouterUsageState.data.usage.day)}</strong></span>
                    <span><small>This week</small><strong>{optionalCurrency(openRouterUsageState.data.usage.week)}</strong></span>
                    <span><small>This month</small><strong>{optionalCurrency(openRouterUsageState.data.usage.month)}</strong></span>
                  </div>
                  <UsageMeterList rows={usageRows("openrouter", openRouterUsageState.data).filter((row) => row.id !== "today")} />
                  <div className="usage-panel__models">
                    <div><span><strong>All time on this key</strong><small>{openRouterUsageState.data.byokUsage.total ? `${currency(openRouterUsageState.data.byokUsage.total)} on your own provider keys` : "OpenRouter credits"}</small></span><strong>{optionalCurrency(openRouterUsageState.data.usage.total)}</strong></div>
                  </div>
                  {openRouterUsageState.data.isFreeTier && <p className="usage-panel__note">This OpenRouter account has not bought credits, so free-model rate limits apply.</p>}
                </>}
              </div>
            )}
            {usageSource === "openai-codex" && (
              <div className="usage-panel" aria-labelledby="codex-usage-title">
                <div className="usage-panel__heading"><span><strong id="codex-usage-title">Codex</strong><small>ChatGPT account token activity</small></span><Button variant="text" onClick={onRefreshCodexUsage} disabled={codexUsageState.loading}>{codexUsageState.loading ? "Loading…" : "Refresh"}</Button></div>
                {codexSetupState(codexUsageState.error) ? <div className="usage-panel__setup"><CodexSetupSteps state={codexSetupState(codexUsageState.error)} /><Button variant="text" onClick={onRefreshCodexUsage}>Check again</Button></div> : codexUsageState.error ? <div className="usage-panel__error"><p role="alert">{codexUsageState.error}</p><Button variant="text" onClick={onRefreshCodexUsage}>Try again</Button></div> : codexUsageState.data && <>
                  <div className="usage-panel__totals">
                    <span><small>Lifetime tokens</small><strong>{codexUsageState.data.lifetimeTokens == null ? "—" : compactNumber(codexUsageState.data.lifetimeTokens)}</strong></span>
                    <span><small>Peak day</small><strong>{codexUsageState.data.peakDailyTokens == null ? "—" : compactNumber(codexUsageState.data.peakDailyTokens)}</strong></span>
                    <span><small>Current streak</small><strong>{codexUsageState.data.currentStreakDays == null ? "—" : `${codexUsageState.data.currentStreakDays}d`}</strong></span>
                  </div>
                  <UsageMeterList rows={usageRows("openai-codex", codexUsageState.data)} />
                  {codexUsageNote(codexUsageState.data) && <p className="usage-panel__note">{codexUsageNote(codexUsageState.data)}</p>}
                  {codexUsageState.data.days?.length > 0 && <>
                    <SettingsGroupHeading>Last 7 days</SettingsGroupHeading>
                    <UsageMeterList compact rows={relativeRows(codexUsageState.data.days.slice(0, 7), { id: (day) => day.date, name: (day) => formatUsageDay(day.date), amount: (day) => day.tokens, value: (day) => `${compactNumber(day.tokens)} tokens` })} />
                  </>}
                </>}
              </div>
            )}
          </section>
        </>}


        {activeSection === "mobile" && <MobileSettings />}

        {activeSection === "shortcuts" && <KeyboardShortcutsSettings />}
      </main>
    </>
  );
}
