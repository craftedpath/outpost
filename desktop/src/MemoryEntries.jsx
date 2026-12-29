import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "./Button";
import { CustomSelect } from "./CustomSelect";
import { Field, Input } from "./Input";
import { formatSidebarTimestamp } from "./messageTime";
import { MotionToggle } from "./Motion";
import { SettingRow } from "./SettingsLayout";
import { getWorkspaceMemory, saveWorkspaceMemory } from "./workspaceProviderClient";

const TYPE_OPTIONS = [
  { value: "project", label: "Project" },
  { value: "reference", label: "Reference" },
  { value: "feedback", label: "Feedback" },
  { value: "user", label: "About you" },
];
const BLANK_DRAFT = { id: "", description: "", type: "project", content: "", pinned: false, expiresOn: "", contentSha256: "" };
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

export function memoryEntryMeta(entry) {
  const type = TYPE_OPTIONS.find((option) => option.value === entry.type)?.label || "Project";
  return [
    entry.pinned ? "Always loaded" : "",
    type,
    entry.expiresOn ? `Until ${entry.expiresOn}` : "",
    entry.updatedAt ? formatSidebarTimestamp(entry.updatedAt) : "",
  ].filter(Boolean).join(" · ");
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
  const [saving, setSaving] = useState(false);
  const [confirmReload, setConfirmReload] = useState(false);
  const loadRef = useRef(0);
  const mounted = useRef(false);
  const contentRef = useRef(null);
  const editing = Boolean(draft);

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
            <CustomSelect label="Type" variant="plain" value={draft.type} options={TYPE_OPTIONS} onChange={(type) => update({ type })} />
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
      {entries.length ? (
        <ul className="memory-entries__list">
          {entries.map((entry) => (
            <li key={entry.id}>
              <button type="button" className="memory-entries__row" onClick={() => open(entry)}>
                <span className="memory-entries__description">{entry.description}</span>
                <span className="memory-entries__meta">{memoryEntryMeta(entry)}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {error ? <p className="workspace-database-error" role="alert">{error}</p> : null}
      {error && connected ? <Button variant="text" disabled={loading} onClick={load}>Try again</Button> : null}
      {loaded ? <Button onClick={() => { setWarning(""); setError(""); setDraft({ ...BLANK_DRAFT }); }}>New memory</Button> : null}
    </div>
  );
}
