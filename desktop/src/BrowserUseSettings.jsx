import { useEffect, useState } from "react";
import { CaretRight } from "@phosphor-icons/react";
import { Button } from "./Button";
import { CustomSelect } from "./CustomSelect";
import { MotionToggle } from "./Motion";
import { CODE_BROWSER_SEARCH_ENGINES, normalizeCodeBrowserSearchEngine } from "./codeBrowser";

const SEARCH_ENGINE_OPTIONS = CODE_BROWSER_SEARCH_ENGINES.map(({ value, label }) => ({ value, label }));

/** Settings > Browser Use: one list of rows, with Chrome tab sharing set up in place. */
export function BrowserUseSettings({ enabled, saving = false, error = "", onToggle, searchEngine, onSearchEngineChange, onOpenExtensions }) {
  const [settingUpChrome, setSettingUpChrome] = useState(false);
  return (
    <>
      <header><h1>Browser Use</h1><p>Outpost opens and uses web pages in its own browser. Pause or take over from the browser at any time.</p></header>
      <section className="app-settings-section app-settings-section--rows-only browser-use-settings">
        <div className="app-setting-row">
          <span><strong>Allow browser use</strong><small>Agents can open pages in Outpost's browser and in Chrome tabs you share.</small></span>
          <MotionToggle className={`toggle${enabled ? " is-on" : ""}`} disabled={saving} onClick={() => onToggle(!enabled)} aria-label="Toggle Allow browser use" aria-pressed={enabled}><span /></MotionToggle>
        </div>
        {error ? <p className="ai-model-settings__error" role="alert">{error}</p> : null}
        <AgentDownloadsRow />
        <div className="app-setting-row">
          <span><strong>Search engine</strong><small>For searches typed in the address bar.</small></span>
          <span className="settings-control">
            <CustomSelect label="Search engine" variant="plain" value={normalizeCodeBrowserSearchEngine(searchEngine)} options={SEARCH_ENGINE_OPTIONS} onChange={onSearchEngineChange} />
          </span>
        </div>
        <button type="button" className="app-setting-row app-setting-row--link" onClick={onOpenExtensions}>
          <span><strong>Extensions</strong><small>Password managers and other Chrome extensions.</small></span>
          <CaretRight size={16} aria-hidden="true" />
        </button>
        <div className={`app-setting-row${settingUpChrome ? " is-expanded" : ""}`}>
          <span><strong>Chrome tabs</strong><small>Share chosen tabs from your own Chrome. Other tabs stay private.</small></span>
          <Button size="sm" aria-expanded={settingUpChrome} onClick={() => setSettingUpChrome((open) => !open)}>{settingUpChrome ? "Done" : "Set up"}</Button>
        </div>
        {settingUpChrome ? <ChromeTabSetup /> : null}
      </section>
    </>
  );
}

/**
 * Lets agent downloads in Outpost's browser save straight to Downloads instead
 * of waiting for an Allow on each file. Off by default; sites can also be
 * allowed one at a time from the download prompt. Hidden outside the app.
 */
function AgentDownloadsRow() {
  const [allow, setAllow] = useState(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let mounted = true;
    window.outpost?.browserAgentDownloads?.().then((state) => { if (mounted) setAllow(Boolean(state?.allow)); }).catch(() => {});
    return () => { mounted = false; };
  }, []);
  if (allow === null) return null;
  async function toggle() {
    setSaving(true);
    try {
      const state = await window.outpost.setBrowserAgentDownloads({ allow: !allow });
      setAllow(Boolean(state?.allow));
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="app-setting-row">
      <span><strong>Downloads without asking</strong><small>Files the agent downloads in Outpost's browser save straight to Downloads.</small></span>
      <MotionToggle className={`toggle${allow ? " is-on" : ""}`} disabled={saving} onClick={toggle} aria-label="Toggle Downloads without asking" aria-pressed={allow}><span /></MotionToggle>
    </div>
  );
}

function ChromeTabSetup() {
  const [browserReady, setBrowserReady] = useState(false);
  const [folder, setFolder] = useState("");
  const [pairingCode, setPairingCode] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let mounted = true;
    window.outpost?.browserState?.().then((state) => { if (mounted) setBrowserReady(Boolean(state?.enabled)); }).catch(() => {});
    const unsubscribe = window.outpost?.onBrowserState?.((state) => setBrowserReady(Boolean(state?.enabled)));
    return () => { mounted = false; unsubscribe?.(); };
  }, []);
  async function run(action) {
    setError("");
    try {
      await action();
    } catch (failure) {
      setError(failure.message || "Chrome setup failed.");
    }
  }
  return (
    <ol className="browser-use-settings__steps">
      <li>
        <span><strong>Load the Outpost extension</strong><small>In Chrome, open Extensions, turn on Developer mode, choose Load unpacked, and pick this folder.</small></span>
        <Button size="sm" onClick={() => run(async () => setFolder(await window.outpost.browserExtensionFolder()))}>Show folder</Button>
        {folder ? <code>{folder}</code> : null}
      </li>
      <li>
        <span><strong>Pair with Outpost</strong><small>The extension pairs itself and stays paired after restarts. Paste this code only if it asks.</small></span>
        <Button size="sm" onClick={() => run(async () => setPairingCode((await window.outpost.pairChrome()).code))}>{pairingCode ? "New code" : "Get code"}</Button>
        {pairingCode ? <input className="browser-use-settings__code" aria-label="Chrome pairing code" value={pairingCode} readOnly onFocus={(event) => event.target.select()} /> : null}
      </li>
      <li>
        <span><strong>Open the side panel</strong><small>{browserReady ? "Click Outpost in Chrome's toolbar to chat beside any tab. Outpost can act in the tab you include." : "Click Outpost in Chrome's toolbar to chat beside any tab. Turn on browser use to let Outpost act in it."}</small></span>
      </li>
      {error ? <p className="ai-model-settings__error" role="alert">{error}</p> : null}
    </ol>
  );
}
