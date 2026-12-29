import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "./Button";
import { ChatQuotes } from "./ChatQuotes.jsx";
import { checkpointChanges } from "./codeHost";

const LISTED_FILES = 4;

/**
 * In a Code thread, lists the files the replaced reply changed and offers to
 * undo them. Files the user changed again since are listed but left alone.
 */
function useReplacedFiles(codeFiles) {
  const key = codeFiles ? JSON.stringify([codeFiles.path, codeFiles.checkpoints]) : "";
  const [state, setState] = useState({ key: "", status: "none", files: [] });

  useEffect(() => {
    if (!codeFiles) return undefined;
    if (!codeFiles.checkpoints?.length) {
      setState({ key, status: "unavailable", files: [] });
      return undefined;
    }
    let live = true;
    setState({ key, status: "loading", files: [] });
    checkpointChanges({ path: codeFiles.path, checkpoints: codeFiles.checkpoints }).then((result) => {
      if (!live) return;
      setState(result?.ok !== false && result?.available
        ? { key, status: "ready", files: result.files || [] }
        : { key, status: "unavailable", files: [] });
    });
    return () => {
      live = false;
    };
  }, [key]);

  if (!codeFiles) return { status: "none", files: [] };
  return state.key === key ? state : { status: "loading", files: [] };
}

function ReplacedFiles({ files, restore, onRestoreChange }) {
  const restorable = files.filter((file) => !file.changedSince).length;
  const label = files.length === 1 ? "1 file" : `${files.length} files`;
  return (
    <div className="message-edit__files">
      <label className="message-edit__restore">
        <input type="checkbox" checked={restore && restorable > 0} disabled={!restorable} onChange={(event) => onRestoreChange(event.target.checked)} />
        <span>Undo the reply's changes to {label}</span>
      </label>
      <ul className="message-edit__file-list">
        {files.slice(0, LISTED_FILES).map((file) => (
          <li key={file.path} title={file.path}>
            <span className="message-edit__file-path">{file.path}</span>
            {file.changedSince ? <span className="message-edit__file-note">changed since, kept</span> : file.status !== "modified" ? <span className="message-edit__file-note">{file.status}</span> : null}
          </li>
        ))}
        {files.length > LISTED_FILES ? <li className="message-edit__file-more">{files.length - LISTED_FILES} more</li> : null}
      </ul>
    </div>
  );
}

/**
 * Edits a sent message in place of its bubble. Enter sends, Shift+Enter adds a
 * line, Escape cancels. Sending replaces the message and the reply after it;
 * the replaced version stays one arrow away.
 */
export function UserMessageEditor({ message, codeFiles = null, onCancel, onSend }) {
  const [value, setValue] = useState(message.text || "");
  const [restore, setRestore] = useState(true);
  const inputRef = useRef(null);
  const replaced = useReplacedFiles(codeFiles);
  const restorable = replaced.status === "ready" && replaced.files.some((file) => !file.changedSince);
  const canSend = Boolean(value.trim()) && replaced.status !== "loading";

  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = "auto";
    input.style.height = `${input.scrollHeight}px`;
  }, [value]);

  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus({ preventScroll: true });
    input.setSelectionRange(input.value.length, input.value.length);
  }, []);

  function send(event) {
    event?.preventDefault();
    if (canSend) onSend(value, { restoreFiles: restore && restorable });
  }

  function handleKeyDown(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
      return;
    }
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) send(event);
  }

  return (
    <form className="message-edit" onSubmit={send}>
      <ChatQuotes quotes={message.quotes} compact />
      <textarea
        ref={inputRef}
        className="message-edit__input"
        rows={1}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={handleKeyDown}
        aria-label="Edit message"
      />
      {replaced.status === "loading" ? <p className="message-edit__note">Checking which files the reply changed…</p> : null}
      {replaced.status === "unavailable" ? <p className="message-edit__note">Files the reply changed stay as they are.</p> : null}
      {replaced.status === "ready" && replaced.files.length ? <ReplacedFiles files={replaced.files} restore={restore} onRestoreChange={setRestore} /> : null}
      <div className="message-edit__actions">
        <Button size="sm" onClick={onCancel}>Cancel</Button>
        <Button size="sm" variant="primary" type="submit" disabled={!canSend}>Send</Button>
      </div>
    </form>
  );
}
