import { AppHeader } from "./AppHeader";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowLeft,
  FileText,
  ListBullets,
  ListNumbers,
  Moon,
  Sun,
  TextB,
  TextItalic,
  Trash,
} from "@phosphor-icons/react";
import { CustomSelect } from "./CustomSelect";
import {
  documentInitialData,
  markdownContentProperty,
} from "./markdownDocument";

const AUTOSAVE_DELAY_MS = 900;
const DOCUMENT_THEME_STORAGE_KEY = "orbit-document-theme";
const TEXT_STYLE_OPTIONS = [
  { value: "p", label: "Paragraph" },
  { value: "h1", label: "Heading 1" },
  { value: "h2", label: "Heading 2" },
  { value: "h3", label: "Heading 3" },
];

function initialDocumentTheme() {
  if (typeof window === "undefined") return "light";
  try {
    return window.localStorage.getItem(DOCUMENT_THEME_STORAGE_KEY) === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

function nodeToMarkdown(node) {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent || "";
  if (!(node instanceof HTMLElement)) return "";

  const children = Array.from(node.childNodes).map(nodeToMarkdown).join("");
  switch (node.tagName) {
    case "H1": return `# ${children.trim()}\n\n`;
    case "H2": return `## ${children.trim()}\n\n`;
    case "H3": return `### ${children.trim()}\n\n`;
    case "H4": return `#### ${children.trim()}\n\n`;
    case "H5": return `##### ${children.trim()}\n\n`;
    case "H6": return `###### ${children.trim()}\n\n`;
    case "P":
    case "DIV": return `${children.trim()}\n\n`;
    case "BR": return "\n";
    case "STRONG":
    case "B": return `**${children}**`;
    case "EM":
    case "I": return `*${children}*`;
    case "S":
    case "DEL": return `~~${children}~~`;
    case "A": {
      const href = node.getAttribute("href");
      return href ? `[${children}](${href})` : children;
    }
    case "LI": {
      const parent = node.parentElement;
      const ordered = parent?.tagName === "OL";
      const index = parent ? Array.from(parent.children).indexOf(node) + 1 : 1;
      return `${ordered ? `${index}.` : "-"} ${children.trim()}\n`;
    }
    case "UL":
    case "OL": return `${children}\n`;
    case "BLOCKQUOTE": return `${children.trim().split("\n").map((line) => `> ${line}`).join("\n")}\n\n`;
    case "PRE": return `\`\`\`\n${node.textContent?.trimEnd() || ""}\n\`\`\`\n\n`;
    case "CODE": return node.parentElement?.tagName === "PRE" ? (node.textContent || "") : `\`${children}\``;
    case "HR": return "---\n\n";
    default: return children;
  }
}

export function htmlToMarkdown(html) {
  const parsed = new DOMParser().parseFromString(html, "text/html");
  const markdown = Array.from(parsed.body.childNodes)
    .map(nodeToMarkdown)
    .join("")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd();
  return markdown ? `${markdown}\n` : "";
}

function markdownHtml(markdown) {
  return renderToStaticMarkup(<Markdown remarkPlugins={[remarkGfm]}>{String(markdown || "")}</Markdown>);
}

function snapshotSignature(snapshot) {
  return JSON.stringify([snapshot.title, snapshot.data]);
}

export function MarkdownDocumentPage({
  database,
  editor,
  creating = false,
  busy = false,
  error = "",
  sidebarToggle = null,
  parentTitle = "",
  onBack,
  onBackLabel = "Back",
  onSave,
  onDelete,
}) {
  const record = editor?.record || { title: "", data: {} };
  const contentProperty = markdownContentProperty(database);
  const recordId = record.id || "new";
  const singular = database?.name || "Document";
  const [title, setTitle] = useState(record.title || "");
  const [textStyle, setTextStyle] = useState("p");
  const [saveStatus, setSaveStatus] = useState("saved");
  const [documentTheme, setDocumentTheme] = useState(initialDocumentTheme);
  const editorRef = useRef(null);
  const selectionRef = useRef(null);
  const saveTimerRef = useRef(null);
  const saveInProgressRef = useRef(false);
  const savePendingRef = useRef(false);
  const changedRef = useRef(false);
  const persistRef = useRef(async () => true);
  const latestRef = useRef({ title: record.title || "", data: documentInitialData(database, record.data) });
  const lastSavedRef = useRef(snapshotSignature(latestRef.current));
  const initialMarkdown = String(record.data?.[contentProperty?.key] || "");
  const initialHtml = useMemo(() => markdownHtml(initialMarkdown), [recordId, contentProperty?.key]);

  useEffect(() => {
    if (editorRef.current) editorRef.current.innerHTML = initialHtml;
  }, [recordId, initialHtml]);

  useEffect(() => {
    const nextTitle = record.title || "";
    const nextData = documentInitialData(database, record.data);
    setTitle(nextTitle);
    latestRef.current = { title: nextTitle, data: nextData };
    lastSavedRef.current = snapshotSignature(latestRef.current);
    changedRef.current = false;
    setSaveStatus("saved");
  }, [recordId, contentProperty?.key]);

  useEffect(() => () => {
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(DOCUMENT_THEME_STORAGE_KEY, documentTheme);
    } catch {
      // The editor still works when browser storage is unavailable.
    }
  }, [documentTheme]);

  const persist = useCallback(async () => {
    if (!onSave) return true;
    if (creating && !changedRef.current) return true;
    if (saveInProgressRef.current) {
      savePendingRef.current = true;
      return true;
    }
    const snapshot = {
      title: latestRef.current.title.trim() || `Untitled ${singular}`,
      data: latestRef.current.data,
    };
    const signature = snapshotSignature(snapshot);
    if (signature === lastSavedRef.current) {
      setSaveStatus("saved");
      return true;
    }

    saveInProgressRef.current = true;
    setSaveStatus("saving");
    try {
      const result = await onSave(snapshot);
      if (result?.error) throw new Error(result.error);
      lastSavedRef.current = signature;
      changedRef.current = snapshotSignature(latestRef.current) !== signature;
      setSaveStatus(changedRef.current ? "unsaved" : "saved");
      return true;
    } catch (caught) {
      const conflict = /revision|conflict|changed/i.test(String(caught?.message || caught || ""));
      setSaveStatus(conflict ? "conflict" : "error");
      return false;
    } finally {
      saveInProgressRef.current = false;
      if (savePendingRef.current) {
        savePendingRef.current = false;
        window.setTimeout(() => void persistRef.current(), 0);
      }
    }
  }, [creating, onSave, singular]);

  useEffect(() => {
    persistRef.current = persist;
  }, [persist]);

  function scheduleSave() {
    setSaveStatus("unsaved");
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => void persistRef.current(), AUTOSAVE_DELAY_MS);
  }

  function updateTitle(value) {
    setTitle(value);
    latestRef.current = { ...latestRef.current, title: value };
    changedRef.current = true;
    scheduleSave();
  }

  function updateData(key, value) {
    const next = { ...latestRef.current.data, [key]: value };
    latestRef.current = { ...latestRef.current, data: next };
    changedRef.current = true;
    scheduleSave();
  }

  function syncMarkdown() {
    if (!editorRef.current || !contentProperty) return;
    updateData(contentProperty.key, htmlToMarkdown(editorRef.current.innerHTML));
  }

  function rememberSelection() {
    const selection = window.getSelection();
    if (!editorRef.current || !selection || !selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (editorRef.current.contains(range.commonAncestorContainer)) selectionRef.current = range.cloneRange();
  }

  function applyFormatting(command, value) {
    editorRef.current?.focus();
    const selection = window.getSelection();
    if (selectionRef.current && selection) {
      selection.removeAllRanges();
      selection.addRange(selectionRef.current);
    }
    window.document.execCommand(command, false, value);
    rememberSelection();
    syncMarkdown();
  }

  function applyTextStyle(value) {
    setTextStyle(value);
    applyFormatting("formatBlock", value);
  }

  async function back() {
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    const saved = await persistRef.current();
    if (saved) onBack?.();
  }

  return (
    <div className="workspace-provider-page workspace-document-page">
      <AppHeader className="workspace-header workspace-provider-header workspace-document-header">
        <div className="workspace-document-header__lead">
          {sidebarToggle}
          <button type="button" className="icon-button workspace-document-back" onClick={back} aria-label={onBackLabel}>
            <ArrowLeft size={16} />
          </button>
          <span className="workspace-document-header__file" aria-hidden="true"><FileText size={16} /></span>
          <label className="workspace-document-title">
            <span className="sr-only">{singular} title</span>
            <input
              value={title}
              onChange={(event) => updateTitle(event.target.value)}
              onBlur={() => void persistRef.current()}
              placeholder={`Untitled ${singular}`}
              autoFocus={creating}
            />
            <small>{parentTitle} / {database?.pluralName || "Documents"}</small>
          </label>
        </div>
        <div className="workspace-document-header__actions">
          <div className="workspace-document-header__toolbar" role="toolbar" aria-label="Document editing toolbar">
            <div className="workspace-document-formatting" aria-label="Markdown formatting">
              <div className="workspace-document-style" onPointerDown={rememberSelection}>
                <CustomSelect
                  label="Text style"
                  value={textStyle}
                  options={TEXT_STYLE_OPTIONS}
                  onChange={applyTextStyle}
                  variant="plain"
                />
              </div>
              <button type="button" aria-label="Bold" title="Bold" onMouseDown={(event) => event.preventDefault()} onClick={() => applyFormatting("bold")}><TextB size={16} /></button>
              <button type="button" aria-label="Italic" title="Italic" onMouseDown={(event) => event.preventDefault()} onClick={() => applyFormatting("italic")}><TextItalic size={16} /></button>
              <button type="button" aria-label="Bulleted list" title="Bulleted list" onMouseDown={(event) => event.preventDefault()} onClick={() => applyFormatting("insertUnorderedList")}><ListBullets size={16} /></button>
              <button type="button" aria-label="Numbered list" title="Numbered list" onMouseDown={(event) => event.preventDefault()} onClick={() => applyFormatting("insertOrderedList")}><ListNumbers size={16} /></button>
            </div>
            <button
              type="button"
              className="workspace-document-theme"
              aria-label={documentTheme === "dark" ? "Use light document theme" : "Use dark document theme"}
              title={documentTheme === "dark" ? "Use light document theme" : "Use dark document theme"}
              aria-pressed={documentTheme === "dark"}
              onClick={() => setDocumentTheme((theme) => (theme === "dark" ? "light" : "dark"))}
            >
              {documentTheme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
            </button>
          </div>
          {!creating && onDelete ? (
            <button type="button" className="icon-button workspace-database-popup__delete" disabled={busy} onClick={onDelete} aria-label={`Delete ${singular}`}>
              <Trash size={16} />
            </button>
          ) : null}
        </div>
      </AppHeader>

      <div className={`workspace-document-body is-${documentTheme}`}>
        <div className="workspace-document-scroll">
          <article
            key={recordId}
            ref={editorRef}
            className="workspace-document-canvas"
            role="textbox"
            aria-label={`${title.trim() || singular} document editor`}
            aria-multiline="true"
            contentEditable
            suppressContentEditableWarning
            spellCheck
            onInput={syncMarkdown}
            onBlur={() => void persistRef.current()}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
                event.preventDefault();
                void persistRef.current();
              }
            }}
            onKeyUp={rememberSelection}
            onMouseUp={rememberSelection}
          />
          {(error || saveStatus === "error" || saveStatus === "conflict") ? (
            <p className="workspace-document-error" role="alert">{error || (saveStatus === "conflict" ? "This document changed elsewhere. Go back and reopen it before editing again." : "Outpost could not save this document. Keep this screen open and try again.")}</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
