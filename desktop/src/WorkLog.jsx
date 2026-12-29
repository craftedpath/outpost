import { useEffect, useRef, useState } from "react";
import { CaretRight, Check, Folder, ClockCounterClockwise, Notebook, X } from "@phosphor-icons/react";
import { AppHeader } from "./AppHeader";
import { Button } from "./Button";
import { ImageLightbox } from "./ImageLightbox.jsx";
import { logDays, logThread } from "./workLogEntries.js";
import "./workLog.css";

export function useLogCount() {
  const [count, setCount] = useState(0);
  useEffect(() => {
    const api = window.outpost;
    if (!api?.countWorkLog) return;
    const refresh = () => api.countWorkLog().then(setCount).catch(() => {});
    refresh();
    return api.onWorkLogChanged(refresh);
  }, []);
  return count;
}

/** One picture per result. The rest open in the viewer, which steps through all of them. */
function Shots({ images, onOpen }) {
  const cover = useRef(null);
  if (!images.length) return null;
  const more = images.length - 1;
  return (
    <button type="button" className="log-shot" aria-label={`Expand: ${images[0].alt}${more ? `, and ${more} more` : ""}`} onClick={() => onOpen({ images, index: 0, refs: images.map(() => cover.current) })}>
      <img loading="lazy" src={images[0].src} alt="" ref={cover} />
      {more ? <span aria-hidden="true">+{more}</span> : null}
    </button>
  );
}

function Item({ entry, lead, open, mark, onOpen }) {
  const hasShots = entry.images.length > 0;
  return (
    <li className={`log-item${lead ? " is-lead" : ""}${hasShots ? " has-shots" : ""}`}>
      <button type="button" className="log-item__text" title="Open the thread" onClick={() => open(entry)}>
        {entry.result}{!lead && entry.state && <span className="log-note"> {entry.state}</span>}
      </button>
      <Shots images={entry.images} onOpen={onOpen} />
      {entry.ask && (
        <div className="log-ask">
          <span>{entry.ask}</span>
          <div>
            <Button size="sm" onClick={() => open(entry)}>Reply</Button>
            <button type="button" className="icon-button" aria-label="Mark as done" title="Mark as done" onClick={() => mark({ id: entry.id, done: true })}><Check size={16} /></button>
          </div>
        </div>
      )}
      <button type="button" className="icon-button log-remove" aria-label="Remove from Log" title="Remove from Log" onClick={() => mark({ id: entry.id, removed: true })}><X size={14} /></button>
    </li>
  );
}

function Post({ post, day, ...actions }) {
  const lead = post.entries[0];
  return (
    <article className="log-post">
      {post.icon ? <img className="log-post__icon" src={post.icon} alt="" /> : <Folder className="log-post__icon" />}
      <div className="log-post__body">
        <header><strong>{post.name || "Outpost"}</strong><span>{day && day + ", "}{lead.time}</span>{lead.state && <span>{lead.state}</span>}</header>
        <ul>{post.entries.map((entry) => <Item key={entry.id} lead={entry === lead} entry={entry} {...actions} />)}</ul>
      </div>
    </article>
  );
}

function Schedules({ runs }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="log-schedules">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ClockCounterClockwise size={16} aria-hidden="true" /><span>{runs.length} {runs.length === 1 ? "schedule" : "schedules"} ran</span>
        <CaretRight size={12} className={open ? "is-open" : undefined} aria-hidden="true" />
      </button>
      {open ? <ul>{runs.map((run) => <li key={run.id}>{run.name}</li>)}</ul> : null}
    </div>
  );
}

export function WorkLog({ bots, onOpenChat, api = window.outpost }) {
  const [data, setData] = useState(null);
  const [onlyWaiting, setOnlyWaiting] = useState(false);
  const [viewer, setViewer] = useState(null);
  const [error, setError] = useState("");
  const [undo, setUndo] = useState(null);
  useEffect(() => {
    if (!api?.listWorkLog) {
      setError("Open the desktop app to see your Log.");
      return;
    }
    let generation = 0;
    const refresh = async () => {
      const current = ++generation;
      try {
        const next = await api.listWorkLog();
        if (current !== generation) return;
        setData((previous) => ({ ...next, seenAt: previous?.seenAt ?? next.seenAt }));
        if (next.entries.length || next.schedules.length) await api.seenWorkLog();
      } catch {
        if (current === generation) setError("Could not read the Log. Reopen it to try again.");
      }
    };
    const unsubscribe = api.onWorkLogChanged(refresh);
    window.addEventListener("focus", refresh);
    refresh();
    return () => {
      generation++;
      unsubscribe();
      window.removeEventListener("focus", refresh);
    };
  }, [api]);

  async function mark(change) {
    try {
      await api.markWorkLog(change);
      setUndo(change.done || change.removed ? change : null);
      setError("");
    } catch {
      setError("Could not update the Log. Try again.");
    }
  }
  function open(entry) {
    const target = logThread(bots, entry);
    if (target) onOpenChat(target);
    else setError("This thread is no longer available.");
  }

  const waiting = data?.entries.filter((entry) => entry.ask).length || 0;
  const days = data ? logDays(data, onlyWaiting) : [];
  return (
    <div className="workspace-provider-page work-log">
        <AppHeader className="workspace-header workspace-provider-header">
          <div className="workspace-header__identity workspace-provider-header__identity">
            <span className="workspace-provider-header__icon" aria-hidden="true"><Notebook size={16} /></span><strong>Log</strong>
          </div>
          <div className="log-filter" role="group" aria-label="Show">
            <Button size="sm" variant={onlyWaiting ? "ghost" : "secondary"} aria-pressed={!onlyWaiting} onClick={() => setOnlyWaiting(false)}>All</Button>
            <Button size="sm" variant={onlyWaiting ? "secondary" : "ghost"} aria-pressed={onlyWaiting} onClick={() => setOnlyWaiting(true)}>Needs you{waiting ? <em>{waiting}</em> : null}</Button>
          </div>
        </AppHeader>
        <div className="workspace-provider-scroll">
          {error && <p role="alert" className="log-empty">{error}</p>}
          {undo && <div className="log-note" role="status">{undo.done ? "Marked done." : "Removed from Log."} <Button size="sm" variant="ghost" onClick={() => mark({ id: undo.id, [undo.done ? "done" : "removed"]: false })}>Undo</Button></div>}
          {data && !data.connected && <p className="log-note">Connect ChatGPT to collect finished work from threads.</p>}
          {data && !days.length && <p className="log-empty">{onlyWaiting ? "Nothing needs you." : "Finished work and schedule runs will appear here."}</p>}
          {days.map((day, index) => {
            const fresh = index === 0 && day.fresh;
            return (
              <section className={`log-day${fresh ? " is-new" : ""}`} aria-label={day.label} key={day.id}>
                {!fresh && <h2>{day.label}</h2>}
                {[...day.posts.values()].map((post) => <Post key={post.id} post={post} day={fresh ? day.label : ""} open={open} mark={mark} onOpen={setViewer} />)}
                {day.schedules.length > 0 && <Schedules runs={day.schedules} />}
              </section>
            );
          })}
        </div>
      {viewer ? <ImageLightbox images={viewer.images} index={viewer.index} onIndex={(index) => setViewer({ ...viewer, index })} getSource={(index) => viewer.refs[index]} onClose={() => setViewer(null)} /> : null}
    </div>
  );
}
