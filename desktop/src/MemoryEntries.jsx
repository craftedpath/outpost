import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button } from "./Button";
import { CustomSelect } from "./CustomSelect";
import { Field, Input } from "./Input";
import { filterMemoryEntries, MEMORY_TYPES, memoryEntryMeta, memoryVersionLabel } from "./memoryList";
import { MotionToggle } from "./Motion";
import { SettingRow } from "./SettingsLayout";
import { getWorkspaceMemory, saveWorkspaceMemory } from "./workspaceProviderClient";

const BLANK_DRAFT = { id: "", description: "", type: "project", content: "", pinned: false, expiresOn: "", contentSha256: "" };
const ROWS_SHOWN = 50;
const SEARCH_FROM = 10;

/** The Memory box starts at a few lines and grows with its text up to this height, then scrolls. */
export const MEMORY_CONTENT_MAX_HEIGHT = 360;

/** Grows a textarea to fit its text, capped at `maxHeight`. */
export function fitTextareaHeight(element, maxHeight = MEMORY_CONTENT_MAX_HEIGHT) {
  if (!element) return;
  element.style.height = "auto";
  const height = Math.min(element.scrollHeight, maxHeight);
  element.style.height = `${height}px`;
  element.style.overflowY = element.scrollHeight > maxHeight ? "auto" : "hidden";
}

function MemoryVersions({ versions, disabled, onRestore }) {
  const [shown, setShown] = useState(null);
  if (!versions.length) return null;
  return (
    <section className="memory-entries__versions" aria-labelledby="memory-versions">
      <h4 id="memory-versions">Earlier versions</h4>
      <ul className="memory-entries__list">
        {versions.map((version) => {
          const { title, detail } = memoryVersionLabel(version);
          const open = shown === version.revision;
          return (
            <li key={version.revision}>
              <button type="button" className="memory-entries__row" aria-expanded={open} onClick={() => setShown(open ? null : version.revision)}>
                <span className="memory-entries__description">{title}</span>
                <span className="memory-entries__meta">{detail}</span>
              </button>
              {open ? (
                <div className="memory-entries__version">
                  <p>{version.content}</p>
                  <Button variant="secondary" disabled={disabled} onClick={() => onRestore(version)}>Restore this version</Button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function scopeEntries(result, recordId) {
  if (!recordId) return result?.memory?.entries || [];
  const memory = result?.recordMemories?.find((entry) => entry.recordId === recordId);
  if (!memory) throw new Error("Agent memory is not turned on for this database.");
  return memory.entries || [];
}

/** The entries of the workspace memory, or of one row's when `recordId` is set. */
export function MemoryEntries({ providerId = "", recordId = "", connected = true, onChanged, onEditingChange }) {
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const [draft, setDraft] = useState(null);
  const [versions, setVersions] = useState([]);
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmReload, setConfirmReload] = useState(false);
  const loadRef = useRef(0);
  const mounted = useRef(false);
  const contentRef = useRef(null);
  const editing = Boolean(draft);
  const found = useMemo(() => filterMemoryEntries(entries, query), [entries, query]);
  const rows = showAll ? found : found.slice(0, ROWS_SHOWN);

  // Before paint, so the dialog's Close row never shows for a moment beside the form's Cancel and Save.
  useLayoutEffect(() => { onEditingChange?.(editing); }, [editing, onEditingChange]);
  useLayoutEffect(() => { fitTextareaHeight(contentRef.current); }, [draft?.content, editing]);

  const load = useCallback(async () => {
    const attempt = ++loadRef.current;
    setLoading(true);
    setError("");
    try {
      const result = await getWorkspaceMemory(providerId, recordId ? { recordIds: [recordId] } : {});
      if (!mounted.current || attempt !== loadRef.current) return;
      if (!recordId && !result?.memory) throw new Error("Local memory could not open.");
      setEntries(scopeEntries(result, recordId));
      setLoaded(true);
    } catch (loadError) {
      if (mounted.current && attempt === loadRef.current) setError(loadError.message || "Memory could not open.");
    } finally {
      if (mounted.current && attempt === loadRef.current) setLoading(false);
    }
  }, [providerId, recordId]);

  useEffect(() => {
    mounted.current = true;
    if (connected) load();
    else {
      setLoading(false);
      setError("Local workspace memory is unavailable.");
    }
    return () => { mounted.current = false; };
  }, [connected, load]);

  async function open(entry) {
    setError("");
    setWarning("");
    setConfirmReload(false);
    try {
      const result = await getWorkspaceMemory(providerId, { entryId: entry.id });
      if (!mounted.current) return;
      if (!result?.entry) throw new Error("This memory could not open.");
      const opened = { ...BLANK_DRAFT, ...result.entry, expiresOn: result.entry.expiresOn || "" };
      setDraft({ ...opened, original: opened });
      setVersions(result.versions || []);
    } catch (openError) {
      if (mounted.current) setError(openError.message || "This memory could not open.");
    }
  }

  async function run(operation) {
    setSaving(true);
    setError("");
    try {
      const result = await operation();
      if (!mounted.current) return;
      setWarning(result?.warning || "");
      setDraft(null);
      onChanged?.();
      await load();
    } catch (saveError) {
      if (mounted.current) setError(saveError.message || "Memory could not be saved.");
    } finally {
      if (mounted.current) setSaving(false);
    }
  }

  function save(event) {
    event.preventDefault();
    const { description, type, content, pinned, expiresOn, id, contentSha256 } = draft;
    run(() => saveWorkspaceMemory(providerId, {
      ...(id ? { id, contentSha256 } : {}),
      ...(!id && recordId ? { recordId } : {}),
      description: description.trim(),
      type,
      content,
      pinned,
      expiresOn: expiresOn || null,
    }));
  }

  function update(changes) {
    setConfirmReload(false);
    setDraft((current) => ({ ...current, ...changes }));
  }

  if (draft) {
    const { original, ...fields } = draft;
    const dirty = !original || JSON.stringify(fields) !== JSON.stringify(original);
    const complete = draft.description.trim() && draft.content.trim();
    return (
      <form className="memory-entries memory-entries__form" onSubmit={save}>
        <h3 className="memory-entries__title">{draft.id ? "Edit memory" : "New memory"}</h3>
        <Field label="Description">
          <Input autoFocus value={draft.description} maxLength={200} disabled={saving} placeholder="One line that says what this holds" onChange={(event) => update({ description: event.target.value })} />
        </Field>
        <Field label="Memory">
          <Input ref={contentRef} kind="long" rows={4} value={draft.content} disabled={saving} placeholder="The facts, links, or decisions to keep." onChange={(event) => update({ content: event.target.value })} />
        </Field>
        <div className="memory-entries__options">
          <Field label="Type">
            <CustomSelect label="Type" variant="plain" value={draft.type} options={MEMORY_TYPES} onChange={(type) => update({ type })} />
          </Field>
          <Field label="Keep until">
            <Input type="date" value={draft.expiresOn} disabled={saving} placeholder="No end date" onChange={(event) => update({ expiresOn: event.target.value })} />
          </Field>
        </div>
        <SettingRow className="memory-entries__pin" title="Load in every thread" detail="Outpost reads it in full at the start of every thread, not only when it is relevant.">
          <MotionToggle className={`toggle${draft.pinned ? " is-on" : ""}`} aria-label="Load in every thread" disabled={saving} onClick={() => update({ pinned: !draft.pinned })} />
        </SettingRow>
        {error ? <p className="workspace-database-error" role="alert">{error}</p> : null}
        {error && draft.id ? <Button variant="text" disabled={saving} onClick={() => {
          if (dirty && !confirmReload) {
            setConfirmReload(true);
            return;
          }
          setError("");
          open(draft);
        }}>{confirmReload ? "Discard edits and reload" : "Reload memory"}</Button> : null}
        {draft.id ? <MemoryVersions key={draft.id} versions={versions} disabled={saving} onRestore={(version) => run(() => saveWorkspaceMemory(providerId, { id: draft.id, contentSha256: draft.contentSha256, restoreRevision: version.revision }))} /> : null}
        <footer className="memory-entries__actions">
          {draft.id ? <Button variant="secondary" className="memory-entries__archive" disabled={saving} onClick={() => run(() => saveWorkspaceMemory(providerId, { id: draft.id, archive: true }))}>Archive</Button> : null}
          <Button variant="ghost" disabled={saving} onClick={() => { setDraft(null); setError(""); }}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={saving || !dirty || !complete}>{saving ? "Saving..." : "Save"}</Button>
        </footer>
      </form>
    );
  }

  return (
    <div className="memory-entries">
      {loading && !loaded ? <p role="status">Loading memory...</p> : null}
      {warning ? <p className="memory-entries__warning" role="status">{warning}</p> : null}
      {loaded && !entries.length ? <p className="memory-entries__empty">Nothing remembered yet.</p> : null}
      {entries.length >= SEARCH_FROM ? <Input kind="search" value={query} onChange={(event) => { setQuery(event.target.value); setShowAll(false); }} placeholder="Search memory" aria-label="Search memory" autoComplete="off" /> : null}
      {entries.length && !found.length ? <p className="memory-entries__empty" role="status">No memory matches "{query.trim()}".</p> : null}
      {rows.length ? (
        <ul className="memory-entries__list">
          {rows.map((entry) => (
            <li key={entry.id}>
              <button type="button" className="memory-entries__row" onClick={() => open(entry)}>
                <span className="memory-entries__description">{entry.description}</span>
                <span className="memory-entries__meta">{memoryEntryMeta(entry)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {found.length > rows.length ? <Button variant="text" onClick={() => setShowAll(true)}>{`Show ${found.length - rows.length} more`}</Button> : null}
      {error ? <p className="workspace-database-error" role="alert">{error}</p> : null}
      {error && connected ? <Button variant="text" disabled={loading} onClick={load}>Try again</Button> : null}
      {loaded ? <Button onClick={() => { setWarning(""); setError(""); setVersions([]); setDraft({ ...BLANK_DRAFT }); }}>New memory</Button> : null}
    </div>
  );
}
