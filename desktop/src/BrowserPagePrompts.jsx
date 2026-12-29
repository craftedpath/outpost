import { Fragment, useEffect, useRef, useState } from "react";
import { ArrowClockwise, Bell, Camera, Clipboard, Key, MapPin, Microphone, ShieldWarning, SquaresFour, WifiSlash } from "@phosphor-icons/react";
import { Button } from "./Button";
import { Field, Input } from "./Input";
import { formatBytes } from "./browserPage";

const PERMISSION_ICONS = {
  camera: Camera,
  microphone: Microphone,
  geolocation: MapPin,
  notifications: Bell,
  "clipboard-read": Clipboard,
  openExternal: SquaresFour,
};

function siteLabel(origin = "") {
  try {
    return new URL(origin).host.replace(/^www\./i, "");
  } catch {
    return origin;
  }
}

/** Lets a long file name wrap after its underscores and dashes, keeping the version and extension together. */
function breakableName(name = "") {
  return name.split(/(?<=[_-])/).map((part, index) => <Fragment key={index}>{index ? <wbr /> : null}{part}</Fragment>);
}

/**
 * Chrome's permission bubble: the site and what it wants, with Block and
 * Allow. The answer is remembered for the site and listed in site info;
 * Escape dismisses it for now without remembering.
 */
export function BrowserPermissionPrompt({ prompt, onAnswer }) {
  const allowRef = useRef(null);
  const site = siteLabel(prompt.origin);
  useEffect(() => {
    allowRef.current?.focus({ preventScroll: true });
  }, [prompt.id]);
  return (
    <section
      className="code-browser__prompt"
      role="alertdialog"
      aria-label={`${site} permission request`}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        onAnswer({ id: prompt.id, allow: false, remember: false });
      }}
    >
      <header className="code-browser__prompt-heading">
        <strong title={site}>{site}</strong>
        <small>wants to</small>
      </header>
      <ul className="code-browser__prompt-list">
        {prompt.labels.map((label, index) => {
          const Icon = PERMISSION_ICONS[prompt.keys?.[index]] || ShieldWarning;
          return <li key={label}><span className="code-browser__prompt-icon" aria-hidden="true"><Icon size={16} /></span>{label}</li>;
        })}
      </ul>
      {prompt.externalUrl ? <p className="code-browser__prompt-detail">{prompt.externalUrl}</p> : null}
      <div className="code-browser__prompt-actions">
        <Button size="sm" onClick={() => onAnswer({ id: prompt.id, allow: false })}>Block</Button>
        <Button ref={allowRef} size="sm" variant="primary" onClick={() => onAnswer({ id: prompt.id, allow: true })}>Allow</Button>
      </div>
    </section>
  );
}

/**
 * A download the agent's page started. The file waits outside Downloads until
 * the user allows it in or cancels it. The agent asked, not the user, so the
 * bubble does not take focus from what the user is typing. Escape cancels.
 * The page's site is shown rather than the file's host, which is often a
 * storage bucket; the file's host stays in the tooltip. "Always allow" lets
 * that site's later agent downloads through without asking, like Chrome's
 * Automatic downloads; site info can take it back.
 */
export function BrowserDownloadPrompt({ prompt, onAnswer }) {
  const [always, setAlways] = useState(false);
  const site = siteLabel(prompt.pageOrigin || prompt.origin);
  const fileHost = siteLabel(prompt.origin);
  const details = [site, prompt.totalBytes > 0 ? formatBytes(prompt.totalBytes) : ""].filter(Boolean).join(" · ");
  return (
    <section
      className="code-browser__prompt"
      role="alertdialog"
      aria-label="Download request"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        onAnswer({ id: prompt.id, allow: false });
      }}
    >
      <header className="code-browser__prompt-heading">
        <strong className="code-browser__prompt-file" title={prompt.filename}>{breakableName(prompt.filename)}</strong>
        {details ? <small title={fileHost && fileHost !== site ? `Downloads from ${fileHost}` : undefined}>{details}</small> : null}
      </header>
      {prompt.pageOrigin ? (
        <label className="code-browser__prompt-check">
          <input type="checkbox" checked={always} onChange={(event) => setAlways(event.target.checked)} />
          <span>Always allow downloads from {site}</span>
        </label>
      ) : null}
      <div className="code-browser__prompt-actions">
        <span className="code-browser__prompt-note">Started by the agent</span>
        <Button size="sm" onClick={() => onAnswer({ id: prompt.id, allow: false })}>Cancel</Button>
        <Button size="sm" variant="primary" onClick={() => onAnswer({ id: prompt.id, allow: true, remember: always ? "always" : false })}>Allow</Button>
      </div>
    </section>
  );
}

/** HTTP sign-in for a site or proxy that asks for a username and password. Nothing typed here is saved. */
export function BrowserSignInPrompt({ prompt, onAnswer }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const userRef = useRef(null);
  useEffect(() => {
    setUsername("");
    setPassword("");
    userRef.current?.focus({ preventScroll: true });
  }, [prompt.id]);
  const cancel = () => onAnswer({ id: prompt.id, allow: false });
  return (
    <div className="code-browser__scrim">
      <form
        className="code-browser__sign-in"
        role="dialog"
        aria-label="Sign in"
        onSubmit={(event) => {
          event.preventDefault();
          onAnswer({ id: prompt.id, allow: true, username, password });
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.stopPropagation();
          cancel();
        }}
      >
        <header>
          <Key size={18} aria-hidden="true" />
          <strong>Sign in</strong>
        </header>
        <p>
          {prompt.proxy ? `The proxy ${prompt.host} needs a username and password.` : `${prompt.host || siteLabel(prompt.origin)} needs a username and password.`}
          {prompt.realm ? ` It says: "${prompt.realm}".` : ""}
        </p>
        {!prompt.secure && !prompt.proxy ? <p className="code-browser__sign-in-warning">This connection is not secure, so others on the network could read what you send.</p> : null}
        <Field label="Username"><Input ref={userRef} value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" spellCheck={false} autoCapitalize="off" /></Field>
        <Field label="Password"><Input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" /></Field>
        <div className="code-browser__prompt-actions">
          <Button size="sm" onClick={cancel}>Cancel</Button>
          <Button size="sm" variant="primary" type="submit">Sign in</Button>
        </div>
      </form>
    </div>
  );
}

/** Shown in place of a page that failed to load or whose page process crashed. */
export function BrowserLoadErrorPage({ error, onRetry, children }) {
  const Icon = error.code === "ERR_INTERNET_DISCONNECTED" ? WifiSlash : ShieldWarning;
  return (
    <div className="code-browser__empty code-browser__error" role="alert">
      <Icon size={28} aria-hidden="true" />
      <strong>{error.title}</strong>
      <p>{error.detail}</p>
      {error.code ? <code>{error.code}</code> : null}
      <Button size="sm" onClick={onRetry}><ArrowClockwise size={14} aria-hidden="true" />Try again</Button>
      {children}
    </div>
  );
}
