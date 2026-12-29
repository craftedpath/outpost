import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ArrowClockwise, Globe, LockSimple, MagnifyingGlass, Plus, Pause, Play, X } from "@phosphor-icons/react";
import { displayBrowserUrl, normalizeCodeBrowserUrl } from "./codeBrowser";
import "./browserWindow.css";

function tabTitle(tab) {
  if (!tab.url || tab.url === "about:blank") return tab.title && tab.title !== "about:blank" ? tab.title : "New Tab";
  return tab.title || displayBrowserUrl(tab.url);
}

function TabIcon({ tab }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [tab.favicon]);
  if (tab.loading) return <span className="native-browser__spinner" aria-hidden="true" />;
  if (tab.favicon && !broken) return <img className="native-browser__favicon" src={tab.favicon} alt="" onError={() => setBroken(true)} />;
  return <Globe className="native-browser__favicon" size={16} aria-hidden="true" />;
}

export function BrowserWindow() {
  const [state, setState] = useState({ tabs: [], activeId: "", paused: false, busy: false, fullScreen: false });
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const address = useRef(null);
  const header = useRef(null);
  const active = state.tabs.find((tab) => tab.id === state.activeId);
  const secure = /^https:\/\//i.test(active?.url || "");
  useEffect(() => {
    const unsubscribe = window.browser.subscribe(setState);
    window.browser
      .command("state")
      .then(setState)
      .catch((error) => setError(error.message));
    return unsubscribe;
  }, []);
  useEffect(() => {
    if (document.activeElement !== address.current)
      setDraft(active?.url === "about:blank" ? "" : active?.url || "");
  }, [active?.url, state.activeId]);
  useEffect(() => {
    const observer = new ResizeObserver(() =>
      window.browser
        .command("layout", { height: Math.ceil(header.current.getBoundingClientRect().height) })
        .catch(() => {}),
    );
    observer.observe(header.current);
    return () => observer.disconnect();
  }, []);
  async function command(operation, input) {
    setError("");
    try {
      const result = await window.browser.command(operation, input);
      if (result?.error) setError(result.error);
    } catch (error) {
      setError(error.message);
    }
  }
  function navigate(event) {
    event.preventDefault();
    const url = normalizeCodeBrowserUrl(draft);
    if (!url) {
      setError("Enter an http or https address.");
      return;
    }
    address.current?.blur();
    command(active ? "act" : "open", active ? { tabId: active.id, kind: "navigate", url } : { url });
  }
  async function openNewTab() {
    await command("open", { url: "about:blank" });
    address.current?.focus();
  }
  function closeTab(tab) {
    if (tab.source === "outpost") command("close", { tabId: tab.id });
  }
  return (
    <section className={`native-browser${state.fullScreen ? " is-full-screen" : ""}`} aria-label="Outpost Browser">
      <header ref={header} className="native-browser__header">
        <div className="native-browser__strip">
          <div className="native-browser__tabs" role="tablist" aria-label="Browser tabs">
            {state.tabs.map((tab) => {
              const selected = tab.id === state.activeId;
              return (
                <div className={`native-browser__tab${selected ? " is-active" : ""}`} key={tab.id}>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    title={tab.openedByAgent ? `${tabTitle(tab)}\nOpened by Outpost` : tab.url}
                    onClick={() => command("focus", { tabId: tab.id })}
                    onAuxClick={(event) => {
                      if (event.button === 1) closeTab(tab);
                    }}
                  >
                    <TabIcon tab={tab} />
                    <span className="native-browser__tab-title">{tabTitle(tab)}</span>
                  </button>
                  {tab.source === "outpost" && (
                    <button
                      type="button"
                      className="native-browser__tab-close"
                      aria-label={`Close ${tab.title || "tab"}`}
                      onClick={() => closeTab(tab)}
                    >
                      <X size={12} weight="bold" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          <button type="button" className="native-browser__new-tab" aria-label="New tab" title="New tab" onClick={openNewTab}>
            <Plus size={16} />
          </button>
        </div>
        <form className="native-browser__toolbar" onSubmit={navigate}>
          <button
            type="button"
            className="native-browser__tool"
            aria-label="Back"
            disabled={!active || active.canGoBack === false}
            onClick={() => command("act", { tabId: active.id, kind: "back" })}
          >
            <ArrowLeft size={16} />
          </button>
          <button
            type="button"
            className="native-browser__tool"
            aria-label="Forward"
            disabled={!active || active.canGoForward === false}
            onClick={() => command("act", { tabId: active.id, kind: "forward" })}
          >
            <ArrowRight size={16} />
          </button>
          <button
            type="button"
            className="native-browser__tool"
            aria-label="Reload"
            disabled={!active}
            onClick={() => command("act", { tabId: active.id, kind: "reload" })}
          >
            <ArrowClockwise size={16} />
          </button>
          <label className="native-browser__omnibox">
            <span className="native-browser__omnibox-icon" aria-hidden="true">
              {editing || !active?.url || active.url === "about:blank" ? <MagnifyingGlass size={14} /> : secure ? <LockSimple size={14} /> : <Globe size={14} />}
            </span>
            <input
              ref={address}
              className="native-browser__address"
              aria-label="Address"
              value={editing ? draft : displayBrowserUrl(draft)}
              onChange={(event) => setDraft(event.target.value)}
              onFocus={(event) => {
                setEditing(true);
                const input = event.currentTarget;
                requestAnimationFrame(() => input.select());
              }}
              onBlur={() => setEditing(false)}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                setDraft(active?.url === "about:blank" ? "" : active?.url || "");
                event.currentTarget.blur();
              }}
              placeholder="Search or enter address"
              spellCheck={false}
              autoComplete="off"
            />
          </label>
          <button
            type="button"
            className={`native-browser__agent${state.paused ? " is-paused" : ""}${state.busy ? " is-busy" : ""}`}
            aria-label={state.paused ? "Resume browser agent" : "Pause browser agent"}
            title={state.paused ? "Resume agent" : "Pause agent"}
            onClick={() => command(state.paused ? "resume" : "pause")}
          >
            <span className="native-browser__agent-dot" aria-hidden="true" />
            <span aria-hidden="true">{state.paused ? "Paused" : "Outpost"}</span>
            {state.paused ? <Play size={12} weight="fill" /> : <Pause size={12} weight="fill" />}
          </button>
        </form>
        {error && (
          <p className="native-browser__notice" role="alert">
            {error}
          </p>
        )}
        <p className="sr-only" role="status">
          {state.paused
            ? "Agent paused. You can use the browser."
            : state.busy
              ? "Outpost is using the browser."
              : "You and Outpost share these tabs."}
        </p>
      </header>
    </section>
  );
}
