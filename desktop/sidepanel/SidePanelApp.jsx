import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ArrowSquareOut, ArrowUp, CaretDown, CaretLeft, CaretRight, Check, DotsThree, EnvelopeSimple, Folder, Globe, NotePencil, PencilSimple, PushPin, Stop, X } from "@phosphor-icons/react";
import { DomeMark } from "../src/DomeMark.jsx";
import { ThreadStatusMark } from "../src/ThreadStatusMark.jsx";
import { applyThreadPatch } from "../src/remoteThreadSync.js";
import { createOutpostConnection } from "./connection.js";
import { WorkCard } from "./WorkCard.jsx";
import { canMarkDone, chatAfterDone, historyGroups, panelRowState, pendingPrompt, shortAge } from "./panelChats.js";

const LIVE = "live";
const NEW = "new";
const chrome = globalThis.chrome;

const threadKey = (placeId, threadId) => `${placeId}|${threadId}`;
const placeOfKey = (key) => String(key || "").slice(0, String(key || "").lastIndexOf("|"));

/** The tab this panel sits beside, kept current as the user switches tabs. */
function useActiveTab() {
  const [tab, setTab] = useState(null);
  useEffect(() => {
    if (!chrome?.tabs) return undefined;
    const refresh = () => chrome.tabs.query({ active: true, currentWindow: true }).then(([current]) => setTab(current || null)).catch(() => {});
    refresh();
    const onActivated = () => refresh();
    const onUpdated = (_id, change, updated) => {
      if (updated.active && (change.url || change.title || change.favIconUrl || change.status)) refresh();
    };
    chrome.tabs.onActivated.addListener(onActivated);
    chrome.tabs.onUpdated.addListener(onUpdated);
    return () => {
      chrome.tabs.onActivated.removeListener(onActivated);
      chrome.tabs.onUpdated.removeListener(onUpdated);
    };
  }, []);
  return tab;
}

/** Closes a popover on a click outside `ref` or on Escape. */
function useDismiss(open, close, ref) {
  useEffect(() => {
    if (!open) return undefined;
    const outside = (event) => {
      if (!ref.current?.contains(event.target)) close();
    };
    const escape = (event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        close();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape, true);
    };
  }, [close, open, ref]);
}

function webTab(tab) {
  return Boolean(tab && /^https?:\/\//.test(tab.url || ""));
}

function hostOf(url) {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function PlaceIcon({ place, size = 14 }) {
  return place?.kind === "agent" ? <DomeMark small className="panel-place-mark" /> : <Folder size={size} />;
}

function Markdown({ text }) {
  return (
    <div className="panel-prose">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{ a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noreferrer" /> }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}

function PromptCard({ message, onAnswer, docked = false }) {
  const [custom, setCustom] = useState("");
  const pending = message.state === "pending";
  return (
    <section className={`panel-prompt${pending ? " is-pending" : ""}${docked ? " is-docked" : ""}${message.permission ? " is-permission" : ""}`}>
      {docked ? <p className="panel-prompt__label">{message.permission ? "Approval from Outpost" : "Question from Outpost"}</p> : null}
      <p className="panel-prompt__question">{message.permission ? message.permission.category : message.question}</p>
      {message.permission ? <p className="panel-prompt__detail">{message.question}</p> : message.detail ? <p className="panel-prompt__detail">{message.detail}</p> : null}
      {pending ? (
        <>
          <div className="panel-prompt__choices">
            {message.choices.map((choice, index) => (
              <button key={choice} type="button" className="panel-prompt__choice" onClick={() => onAnswer({ messageId: message.id, choiceIndex: index })}>
                <span className="panel-prompt__key">{index + 1}</span>
                <span>{choice}</span>
              </button>
            ))}
          </div>
          {message.allowCustom ? (
            <form
              className="panel-prompt__custom"
              onSubmit={(event) => {
                event.preventDefault();
                if (custom.trim()) onAnswer({ messageId: message.id, text: custom.trim() });
              }}
            >
              <input value={custom} onChange={(event) => setCustom(event.target.value)} placeholder="Or type your answer" aria-label="Your answer" />
            </form>
          ) : null}
        </>
      ) : (
        <p className="panel-prompt__answer"><Check size={12} weight="bold" /> {message.answer || (message.state === "dismissed" ? "Dismissed" : "Answered")}</p>
      )}
    </section>
  );
}

function Message({ message, thread, onAnswer }) {
  if (message.kind === "user") {
    return (
      <div className={`panel-message is-user${message.pending ? " is-pending" : ""}`}>
        <div className="panel-bubble">{message.text}</div>
      </div>
    );
  }
  if (message.kind === "assistant") {
    const live = thread.running && message.work?.state === "working";
    return (
      <div className="panel-message is-assistant">
        {message.work ? <WorkCard work={message.work} live={live} waiting={live && (thread.status === "approval" || thread.status === "input")} /> : null}
        {message.text ? <Markdown text={message.text} /> : null}
      </div>
    );
  }
  if (message.kind === "prompt") return <PromptCard message={message} onAnswer={onAnswer} />;
  if (message.kind === "error") return <p className="panel-message is-error">{message.text}</p>;
  if (message.kind === "notice") return <p className="panel-message is-notice">{message.text}</p>;
  return null;
}

function EmptyThread({ tab }) {
  const onPage = webTab(tab);
  return (
    <div className="panel-empty">
      <DomeMark working className="panel-empty__mark" />
      <p className="panel-empty__title">{onPage ? "Ask about this page" : "Ask Outpost anything"}</p>
      <p className="panel-empty__body">{onPage ? "Outpost can read it, click through it and fill things in for you." : "Outpost can work in your browser, your folders and your connected apps."}</p>
    </div>
  );
}

/** Chat history, under the title: New chat, the place's chats by day with a check to mark one done, then Closed. */
function HistoryMenu({ place, activeKey, onOpen, onNew, onDone, onReopen }) {
  const groups = historyGroups(place);
  const closed = place?.done || [];
  return (
    <div className="panel-pop panel-pop--history" role="menu" aria-label="Chat history">
      <p className="panel-pop__heading">Chat history</p>
      <button type="button" role="menuitem" className="panel-pop__row" onClick={onNew}>
        <NotePencil size={15} />
        <span>New chat</span>
      </button>
      {groups.map((group) => (
        <section key={group.id} aria-label={group.label}>
          <p className="panel-pop__group">{group.label}</p>
          {group.threads.map((thread) => {
            const state = thread.key === activeKey && thread.status !== "working" && thread.status !== "approval" && thread.status !== "input" ? "" : panelRowState(thread);
            const working = thread.status === "working";
            return (
              <div key={thread.key} className={`panel-pop__item${thread.key === activeKey ? " is-current" : ""}${thread.unread ? " is-unread" : ""}`}>
                <button type="button" role="menuitem" className="panel-pop__open" title={thread.title} onClick={() => onOpen(thread)}>
                  <span className="panel-pop__title">{thread.title}</span>
                </button>
                <span className="panel-pop__meta">
                  {thread.pinned ? <PushPin size={12} weight="fill" aria-label="Pinned" /> : null}
                  {state ? <ThreadStatusMark state={state} /> : <span>{shortAge(thread.updatedAt)}</span>}
                  {working ? null : (
                    <button type="button" className="panel-pop__done" aria-label={`Mark ${thread.title} done`} title="Mark done" onClick={() => onDone(thread)}>
                      <Check size={13} />
                    </button>
                  )}
                </span>
              </div>
            );
          })}
        </section>
      ))}
      {closed.length ? (
        <section aria-label="Closed">
          <p className="panel-pop__group">Closed</p>
          {closed.map((thread) => (
            <div key={thread.key} className="panel-pop__item is-closed">
              <button type="button" role="menuitem" className="panel-pop__open" title={`Reopen ${thread.title}`} onClick={() => onReopen(thread)}>
                <span className="panel-pop__title">{thread.title}</span>
              </button>
              <span className="panel-pop__meta"><span>{shortAge(thread.updatedAt)}</span></span>
            </div>
          ))}
        </section>
      ) : null}
      {!groups.length && !closed.length ? <p className="panel-pop__empty">No chats yet</p> : null}
    </div>
  );
}

/** The ... menu: Rename, Pin, Move to folder, Mark as unread and Mark done. */
function ChatMenu({ row, places, placeId, doneReady, onAction, onClose }) {
  const [moving, setMoving] = useState(false);
  const pick = (action, extra) => {
    onClose();
    onAction(action, extra);
  };
  if (moving) {
    return (
      <div className="panel-pop panel-pop--menu" role="menu" aria-label="Move to folder">
        <button type="button" className="panel-pop__row is-back" onClick={() => setMoving(false)}>
          <CaretLeft size={13} weight="bold" />
          <span>Move to folder</span>
        </button>
        {places.map((place) => (
          <button key={place.id} type="button" role="menuitem" className="panel-pop__row" disabled={place.id === placeId} onClick={() => pick("move", { placeId: place.id })}>
            <PlaceIcon place={place} size={16} />
            <span>{place.name}</span>
            {place.id === placeId ? <Check size={13} weight="bold" className="panel-pop__check" /> : null}
          </button>
        ))}
      </div>
    );
  }
  const working = row?.status === "working";
  return (
    <div className="panel-pop panel-pop--menu" role="menu" aria-label="Chat actions">
      <button type="button" role="menuitem" className="panel-pop__row" disabled={!row} onClick={() => pick("rename")}>
        <PencilSimple size={16} /><span>Rename…</span>
      </button>
      <button type="button" role="menuitem" className="panel-pop__row" disabled={!row} onClick={() => pick("pin")}>
        <PushPin size={16} /><span>{row?.pinned ? "Unpin" : "Pin"}</span>
      </button>
      {places.length > 1 ? (
        <button type="button" role="menuitem" className="panel-pop__row" disabled={!row || working} title={working ? "Wait for Outpost to finish" : undefined} onClick={() => setMoving(true)}>
          <Folder size={16} /><span>Move to folder</span><CaretRight size={12} weight="bold" className="panel-pop__caret" />
        </button>
      ) : null}
      <button type="button" role="menuitem" className="panel-pop__row" disabled={!row || (!row.unread && !row.canMarkUnread)} onClick={() => pick("unread")}>
        <EnvelopeSimple size={16} /><span>{row?.unread ? "Mark as read" : "Mark as unread"}</span>
      </button>
      <div className="panel-pop__sep">
        <button type="button" role="menuitem" className="panel-pop__row" disabled={!doneReady} onClick={() => pick("done")}>
          <Check size={16} /><span>Mark done</span><kbd>⇧⌘D</kbd>
        </button>
      </div>
    </div>
  );
}

/** Under the field, where Envoy has its Project picker: the folder the chat runs in. */
function FolderPicker({ places, place, locked, onPick }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, ref);
  if (!place) return <span />;
  return (
    <div className="panel-folder" ref={ref}>
      <button
        type="button"
        className={`panel-chip panel-folder__button${open ? " is-open" : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={places.length < 2 || locked}
        title={locked ? "Wait for Outpost to finish to move this chat" : "Folder"}
        onClick={() => setOpen(!open)}
      >
        <PlaceIcon place={place} size={13} />
        <span className="panel-chip__label">{place.name}</span>
        {places.length > 1 ? <CaretDown size={10} /> : null}
      </button>
      {open ? (
        <div className="panel-pop panel-pop--folder" role="menu" aria-label="Folder">
          <p className="panel-pop__heading">Folder</p>
          {places.map((candidate) => (
            <button
              key={candidate.id}
              type="button"
              role="menuitem"
              className="panel-pop__row"
              onClick={() => {
                setOpen(false);
                if (candidate.id !== place.id) onPick(candidate);
              }}
            >
              <PlaceIcon place={candidate} size={16} />
              <span>{candidate.name}</span>
              {candidate.id === place.id ? <Check size={13} weight="bold" className="panel-pop__check" /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function ModelPicker({ catalog, current, onPick }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, close, ref);
  if (!catalog?.groups?.length) return null;
  return (
    <div className="panel-model" ref={ref}>
      <button type="button" className="panel-chip" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="panel-chip__label">{current?.label || "Default model"}</span>
        <CaretDown size={10} />
      </button>
      {open ? (
        <div className="panel-model__menu" role="listbox" aria-label="Model">
          {catalog.groups.filter((group) => group.models.length).map((group) => (
            <div key={group.id} className="panel-model__group">
              <p className="panel-model__group-label">{group.label}</p>
              {group.models.map((model) => {
                const selected = current?.providerId === group.id && current?.model === model.value;
                return (
                  <button
                    key={model.value}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    className={`panel-model__option${selected ? " is-selected" : ""}`}
                    onClick={() => {
                      setOpen(false);
                      onPick({ providerId: group.id, model: model.value, label: model.label });
                    }}
                  >
                    <span>{model.label}</span>
                    {selected ? <Check size={12} weight="bold" /> : null}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Composer({ thread, isNew, tab, includeTab, onToggleTab, doneReady, onDone, prompt, onAnswer, onSend, onStop, places, place, onPickPlace, catalog, model, onPickModel, draft, setDraft, disabled }) {
  const input = useRef(null);
  useLayoutEffect(() => {
    const element = input.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 180)}px`;
  }, [draft]);
  useEffect(() => {
    input.current?.focus();
  }, [thread?.key]);
  const running = Boolean(thread?.running);
  const canSend = Boolean(draft.trim()) && !disabled;
  const submit = () => {
    if (!canSend) return;
    onSend(draft.trim());
  };
  const onPage = webTab(tab);
  return (
    <div className={`panel-dock${disabled ? " is-disabled" : ""}`}>
      {prompt ? <PromptCard key={prompt.id} message={prompt} onAnswer={onAnswer} docked /> : null}
      <div className="panel-dock__above">
        {onPage ? (
          <button
            type="button"
            className={`panel-chip panel-tab-chip${includeTab ? " is-on" : ""}`}
            aria-pressed={includeTab}
            title={includeTab ? "Outpost sees and can use this tab. Click to leave it out." : "Let Outpost see and use this tab"}
            onClick={onToggleTab}
          >
            {tab.favIconUrl ? <img src={tab.favIconUrl} alt="" width="14" height="14" /> : <Globe size={14} />}
            <span className="panel-chip__label">{tab.title || hostOf(tab.url)}</span>
            {includeTab ? <X size={10} className="panel-tab-chip__x" /> : null}
          </button>
        ) : <span />}
        {doneReady ? (
          <button type="button" className="panel-done-hint" title="Mark this chat done" onClick={onDone}>
            <kbd>⇧⌘D</kbd>
            <span>Mark done</span>
          </button>
        ) : null}
      </div>
      <form
        className="panel-field"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {thread?.queued?.length ? <p className="panel-field__queued">{thread.queued.length} queued after this run</p> : null}
        <div className="panel-field__row">
          <textarea
            ref={input}
            rows={1}
            value={draft}
            placeholder={running ? "Add to the queue" : isNew ? "Ask, or give Outpost a task" : onPage ? "Reply, or ask about this page" : "Reply to Outpost"}
            aria-label="Message Outpost"
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
                event.preventDefault();
                submit();
              }
            }}
          />
          {running && !draft.trim() ? (
            <button type="button" className="panel-send is-stop" aria-label="Stop" onClick={onStop}><Stop size={13} weight="fill" /></button>
          ) : (
            <button type="submit" className="panel-send" aria-label="Send" disabled={!canSend}><ArrowUp size={14} weight="bold" /></button>
          )}
        </div>
      </form>
      <div className="panel-dock__under">
        <FolderPicker places={places} place={place} locked={running || thread?.status === "approval" || thread?.status === "input"} onPick={onPickPlace} />
        <ModelPicker catalog={catalog} current={model} onPick={onPickModel} />
      </div>
    </div>
  );
}

function ConnectionNotice({ state, detail, onRetry, onPair }) {
  const [code, setCode] = useState("");
  if (state === "open") return null;
  if (state === "unpaired") {
    return (
      <div className="panel-notice">
        <DomeMark className="panel-notice__mark" />
        <p className="panel-notice__title">Connect to Outpost</p>
        <p className="panel-notice__body">{detail || "Open Outpost on this Mac. In Settings, Browser Use, Chrome tabs, choose Set up, then Show folder. This extension pairs itself once Outpost has set it up."}</p>
        <form
          className="panel-notice__pair"
          onSubmit={(event) => {
            event.preventDefault();
            if (code.trim()) onPair(code.trim());
          }}
        >
          <input value={code} onChange={(event) => setCode(event.target.value)} placeholder="Or paste a pairing code" aria-label="Pairing code" />
        </form>
        <button type="button" className="panel-button" onClick={onRetry}>Try again</button>
      </div>
    );
  }
  return (
    <div className="panel-banner" role="status">
      <span>{state === "offline" ? "Outpost isn't reachable. Open Outpost on this Mac." : "Connecting to Outpost…"}</span>
      {state === "offline" ? <button type="button" className="panel-banner__retry" onClick={onRetry}>Retry</button> : null}
    </div>
  );
}

/** The chat title, renamed in place from the ... menu. */
function TitleEditor({ title, onSave, onCancel }) {
  const [value, setValue] = useState(title);
  const input = useRef(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  return (
    <form
      className="panel-head__rename"
      onSubmit={(event) => {
        event.preventDefault();
        const name = value.trim();
        if (name && name !== title) onSave(name);
        else onCancel();
      }}
    >
      <input
        ref={input}
        value={value}
        aria-label="Chat name"
        maxLength={200}
        onChange={(event) => setValue(event.target.value)}
        onBlur={(event) => event.currentTarget.form?.requestSubmit()}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onCancel();
          }
        }}
      />
    </form>
  );
}

export function SidePanelApp({ connectionFactory = createOutpostConnection }) {
  const [connection, setConnection] = useState({ state: "connecting", detail: "" });
  const [places, setPlaces] = useState([]);
  const [catalog, setCatalog] = useState(null);
  const [threads, setThreads] = useState({});
  const [placeId, setPlaceId] = useState("");
  const [activeKey, setActiveKey] = useState("");
  const [popover, setPopover] = useState(() => new URLSearchParams(location.search).get("popover") || "");
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState("");
  const [includeTab, setIncludeTab] = useState(true);
  const [pendingModel, setPendingModel] = useState(null);
  const [error, setError] = useState("");
  const [browserUse, setBrowserUse] = useState(true);
  const tab = useActiveTab();
  const client = useRef(null);
  const subscribed = useRef(new Set());
  const activeKeyRef = useRef(activeKey);
  activeKeyRef.current = activeKey;
  const lineageRef = useRef("");
  const scroller = useRef(null);
  const pinnedToBottom = useRef(true);
  const head = useRef(null);
  const closePopover = useCallback(() => setPopover(""), []);
  useDismiss(Boolean(popover), closePopover, head);

  const subscribe = useCallback(async (key) => {
    if (!key || key.endsWith(`|${NEW}`) || subscribed.current.has(key)) return;
    subscribed.current.add(key);
    try {
      await client.current?.request("thread.subscribe", { key });
    } catch (failure) {
      subscribed.current.delete(key);
      setError(failure.message);
    }
  }, []);

  const unsubscribe = useCallback((key) => {
    if (!subscribed.current.delete(key)) return;
    client.current?.request("thread.unsubscribe", { key }).catch(() => {});
  }, []);

  // One connection for the panel's life.
  useEffect(() => {
    chrome?.storage?.local.get(["includeTab", "lastKey"]).then((stored) => {
      if (typeof stored.includeTab === "boolean") setIncludeTab(stored.includeTab);
      if (stored.lastKey) setActiveKey((current) => current || stored.lastKey);
    }).catch(() => {});
    const connectionClient = connectionFactory({
      onState: setConnection,
      onEvent: (frame) => {
        if (typeof frame.browserUse === "boolean") setBrowserUse(frame.browserUse);
        if (frame.event === "places") setPlaces(frame.places || []);
        else if (frame.event === "catalog") setCatalog(frame.catalog || null);
        else if (frame.event === "thread") {
          setThreads((current) => {
            if (frame.missing) {
              const { [frame.key]: _gone, ...rest } = current;
              return rest;
            }
            const next = frame.snapshot || applyThreadPatch(current[frame.key], frame.patch);
            return next ? { ...current, [frame.key]: next } : current;
          });
          if (frame.missing && frame.key === activeKeyRef.current) subscribed.current.delete(frame.key);
        }
      },
      onOpen: async () => {
        subscribed.current = new Set();
        const result = await connectionClient.request("places.subscribe").catch((failure) => {
          setError(failure.message);
          return null;
        });
        if (result?.places) setPlaces(result.places);
        if (result?.catalog) setCatalog(result.catalog);
        if (activeKeyRef.current) await subscribe(activeKeyRef.current);
      },
    });
    client.current = connectionClient;
    connectionClient.start();
    return () => connectionClient.stop();
  }, [connectionFactory, subscribe]);

  // Default to the Agent's current chat once places arrive.
  useEffect(() => {
    if (!places.length) return;
    const keyPlace = places.find((place) => place.id === placeOfKey(activeKey));
    if (keyPlace) {
      if (keyPlace.id !== placeId) setPlaceId(keyPlace.id);
      return;
    }
    const agent = places.find((place) => place.kind === "agent") || places[0];
    setPlaceId(agent.id);
    setActiveKey(threadKey(agent.id, LIVE));
  }, [activeKey, placeId, places]);

  // Follow the open chat, and follow it when the desktop parks it under a new key.
  useEffect(() => {
    if (!activeKey || connection.state !== "open") return;
    void subscribe(activeKey);
    chrome?.storage?.local.set({ lastKey: activeKey }).catch(() => {});
    for (const key of subscribed.current) if (key !== activeKey) unsubscribe(key);
  }, [activeKey, connection.state, subscribe, unsubscribe]);

  const thread = threads[activeKey] || null;
  useEffect(() => {
    if (thread?.lineage) lineageRef.current = thread.lineage;
  }, [thread?.lineage]);
  useEffect(() => {
    if (thread || !activeKey || activeKey.endsWith(`|${NEW}`) || !lineageRef.current) return;
    const moved = places.flatMap((place) => place.threads || []).find((candidate) => candidate.lineage === lineageRef.current && candidate.key !== activeKey);
    if (moved) setActiveKey(moved.key);
  }, [activeKey, places, thread]);

  // Keep the newest message in view unless the user scrolled up.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element && pinnedToBottom.current) element.scrollTop = element.scrollHeight;
  }, [thread]);

  useEffect(() => setRenaming(false), [activeKey]);

  const place = places.find((candidate) => candidate.id === placeId) || null;
  const row = (place?.threads || []).find((candidate) => candidate.key === activeKey) || null;
  const isNew = activeKey.endsWith(`|${NEW}`);
  const model = pendingModel && isNew ? pendingModel : thread?.model || pendingModel || null;
  const doneReady = !isNew && Boolean(row) && canMarkDone(thread);
  const prompt = isNew ? null : pendingPrompt(thread);

  async function run(action) {
    setError("");
    try {
      return await action();
    } catch (failure) {
      setError(failure.message || "Outpost could not do that.");
      return null;
    }
  }

  async function tabContext() {
    if (!includeTab || !webTab(tab)) return "";
    let shared = false;
    if (browserUse) {
      const result = await chrome.runtime.sendMessage({ type: "share", tabId: tab.id }).catch((failure) => ({ error: failure.message }));
      shared = !result?.error;
    }
    const line = `Context from the Outpost side panel in Chrome: the user is looking at the Chrome tab "${tab.title || hostOf(tab.url)}" (${tab.url}).`;
    return shared
      ? `${line} That tab is shared with Outpost, so it is listed with the Chrome tabs and you can read and act on it with the browser tools.`
      : `${line} Outpost cannot control that tab because Browser Use is off, so read it in Outpost's own browser if you need its content.`;
  }

  async function send(text) {
    const key = activeKey || threadKey(placeId, NEW);
    setDraft("");
    pinnedToBottom.current = true;
    const result = await run(async () => {
      const context = await tabContext();
      const fields = key.endsWith(`|${NEW}`) && pendingModel ? { providerId: pendingModel.providerId, model: pendingModel.model } : {};
      return client.current.request("message.send", { key, text, context, clientMessageId: crypto.randomUUID(), modifier: false, ...fields });
    });
    if (!result) {
      setDraft(text);
      return;
    }
    if (result.key && result.key !== key) setActiveKey(result.key);
    setPendingModel(null);
  }

  function startNewChat(target = placeId) {
    setPopover("");
    setPendingModel(null);
    setActiveKey(threadKey(target, NEW));
  }

  function openChat(key) {
    setPopover("");
    pinnedToBottom.current = true;
    setActiveKey(key);
  }

  async function pickModel(next) {
    if (isNew || !thread) {
      setPendingModel(next);
      return;
    }
    setPendingModel(next);
    await run(() => client.current.request("thread.settings", { key: activeKey, providerId: next.providerId, model: next.model }));
  }

  function toggleTab() {
    const next = !includeTab;
    setIncludeTab(next);
    chrome?.storage?.local.set({ includeTab: next }).catch(() => {});
  }

  /** Closes a chat as the desktop's Mark done does, and shows the next one. */
  async function markDone(target) {
    const next = target.key === activeKey ? chatAfterDone(place, target.key) : null;
    const result = await run(() => client.current.request("thread.close", { key: target.key }));
    if (result && target.key === activeKey) setActiveKey(next || threadKey(placeOfKey(target.key), NEW));
    return result;
  }

  /** An action on the open chat, sent the way the phone's thread menu sends it. */
  async function chatAction(action, extra = {}) {
    if (!row) return null;
    if (action === "rename") {
      setRenaming(true);
      return null;
    }
    if (action === "pin") return run(() => client.current.request("thread.pin", { key: row.key, pinned: !row.pinned }));
    if (action === "unread") return run(() => client.current.request("thread.unread", { key: row.key, unread: !row.unread }));
    if (action === "move") return run(() => client.current.request("thread.move", { key: row.key, ...extra }));
    if (action === "done") return markDone(row);
    return null;
  }

  async function reopen(closed) {
    const result = await run(() => client.current.request("thread.reopen", { key: closed.key }));
    if (result) openChat(closed.key);
  }

  /** The folder under the field: a new chat starts there; an open chat moves there. */
  function pickPlace(target) {
    if (isNew || !row) {
      setPlaceId(target.id);
      startNewChat(target.id);
      return;
    }
    void chatAction("move", { placeId: target.id });
  }

  const openInOutpost = () => run(() => client.current.request("thread.show", { key: activeKey || threadKey(placeId, LIVE) }));

  // Shift+Cmd+D marks the open chat done, as in Envoy.
  const markDoneRef = useRef(null);
  markDoneRef.current = () => {
    if (doneReady) void markDone(row);
  };
  useEffect(() => {
    const onKey = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === "d") {
        event.preventDefault();
        markDoneRef.current?.();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const answer = (params) => run(() => client.current.request("prompt.answer", { key: activeKey, ...params }));
  const stop = () => run(() => client.current.request("run.stop", { key: activeKey }));
  const messages = isNew ? [] : (thread?.messages || []).filter((message) => message !== prompt);
  const title = isNew ? "New chat" : thread?.title || row?.title || "Outpost";
  const connected = connection.state === "open";

  return (
    <div className="panel">
      <header className="panel-head" ref={head}>
        {renaming && row ? (
          <TitleEditor
            title={title}
            onCancel={() => setRenaming(false)}
            onSave={(name) => {
              setRenaming(false);
              void run(() => client.current.request("thread.rename", { key: row.key, name }));
            }}
          />
        ) : (
          <button
            type="button"
            className={`panel-head__title${popover === "history" ? " is-open" : ""}`}
            aria-haspopup="menu"
            aria-expanded={popover === "history"}
            aria-label={`${title}. Open chat history`}
            disabled={!place}
            onClick={() => setPopover(popover === "history" ? "" : "history")}
          >
            <strong>{title}</strong>
            <CaretDown size={12} weight="bold" />
          </button>
        )}
        <span className="panel-head__actions">
          <button type="button" className={`panel-icon-button${popover === "menu" ? " is-active" : ""}`} aria-label="Chat actions" title="Chat actions" aria-haspopup="menu" aria-expanded={popover === "menu"} disabled={!connected} onClick={() => setPopover(popover === "menu" ? "" : "menu")}>
            <DotsThree size={16} weight="bold" />
          </button>
          <button type="button" className="panel-icon-button" aria-label="Open in Outpost" title="Open in Outpost" disabled={!connected} onClick={openInOutpost}>
            <ArrowSquareOut size={15} />
          </button>
        </span>
        {popover === "history" && place ? (
          <HistoryMenu
            place={place}
            activeKey={activeKey}
            onOpen={(target) => openChat(target.key)}
            onNew={() => startNewChat()}
            onDone={(target) => void markDone(target)}
            onReopen={(target) => void reopen(target)}
          />
        ) : null}
        {popover === "menu" ? <ChatMenu row={row} places={places} placeId={placeId} doneReady={doneReady} onAction={chatAction} onClose={closePopover} /> : null}
      </header>
      <ConnectionNotice
        state={connection.state}
        detail={connection.detail}
        onRetry={() => client.current?.reconnect()}
        onPair={(code) => chrome.runtime.sendMessage({ type: "pair", code }).then((result) => {
          if (result?.error) setError(result.error);
          else client.current?.reconnect();
        })}
      />
      {connection.state === "unpaired" ? null : (
        <div
          className="panel-body panel-transcript"
          ref={scroller}
          onScroll={(event) => {
            const element = event.currentTarget;
            pinnedToBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 48;
          }}
        >
          {messages.length ? messages.map((message) => <Message key={message.id} message={message} thread={thread} onAnswer={answer} />) : <EmptyThread tab={tab} />}
        </div>
      )}
      {error ? (
        <p className="panel-error" role="alert">
          <span>{error}</span>
          <button type="button" aria-label="Dismiss" onClick={() => setError("")}><X size={12} /></button>
        </p>
      ) : null}
      {connection.state === "unpaired" ? null : (
        <Composer
          thread={isNew ? null : thread}
          isNew={isNew || !messages.length}
          tab={tab}
          includeTab={includeTab}
          onToggleTab={toggleTab}
          doneReady={doneReady}
          onDone={() => void markDone(row)}
          prompt={prompt}
          onAnswer={answer}
          onSend={send}
          onStop={stop}
          places={places}
          place={place}
          onPickPlace={pickPlace}
          catalog={catalog}
          model={model}
          onPickModel={pickModel}
          draft={draft}
          setDraft={setDraft}
          disabled={!connected}
        />
      )}
    </div>
  );
}
