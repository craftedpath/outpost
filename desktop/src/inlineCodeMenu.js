import { looksLikeCodebaseFile, looksLikeLocalPath } from "./codebaseFilePath.js";

/** Returns `path` relative to `root`, or "" when it sits outside that folder. */
export function pathInsideRoot(path, root) {
  const folder = String(root || "").replace(/\/+$/, "");
  const target = String(path || "");
  if (!folder || !target.startsWith(`${folder}/`)) return "";
  return target.slice(folder.length + 1);
}

/**
 * Chooses the right-click actions for inline code in a chat reply. Paths that
 * exist get open, reveal, editor, copy, and add-to-message actions; a path that
 * is gone or cannot be resolved keeps Copy path only; other code keeps Copy.
 *
 * @param {{ text: string, target?: { path: string, exists: boolean, kind: string }, root?: string, editors?: Array<{ id: string, name: string }>, canOpenInOutpost?: boolean, canAddToMessage?: boolean }} options
 * @returns {Array<{ id: string, action: string, label: string, value?: string, editorId?: string, separatorBefore?: boolean, submenu?: Array<object> }>}
 */
export function inlineCodeMenuItems({ text, target, root = "", editors = [], canOpenInOutpost = false, canAddToMessage = false }) {
  const raw = String(text || "").trim();
  if (!looksLikeLocalPath(raw)) return [{ id: "copy", action: "copy", label: "Copy", value: raw }];
  if (!target?.exists || !target.path) {
    // A missing path with spaces is as likely a command, such as `/usr/bin/env node`.
    const label = looksLikeCodebaseFile(raw) ? "Copy path" : "Copy";
    return [{ id: label === "Copy" ? "copy" : "copy-path", action: "copy", label, value: raw }];
  }

  const relative = pathInsideRoot(target.path, root);
  const items = target.kind === "dir"
    ? [{ id: "open", action: "open", label: "Open in Finder" }]
    : [
      { id: "open", action: "open", label: "Open" },
      ...(canOpenInOutpost && relative ? [{ id: "open-in-outpost", action: "open-in-outpost", label: "Open in Outpost" }] : []),
      { id: "reveal", action: "reveal", label: "Reveal in Finder" },
    ];
  // Finder already has its own row; terminals only make sense for folders.
  const editorItems = editors.filter((editor) => (editor.kind || "editor") === "editor" || (editor.kind === "terminal" && target.kind === "dir")).map((editor) => ({ id: `editor-${editor.id}`, action: "editor", editorId: editor.id, label: editor.name }));
  if (editorItems.length === 1) items.push({ ...editorItems[0], label: `Open in ${editorItems[0].label}` });
  if (editorItems.length > 1) items.push({ id: "open-in", action: "", label: "Open in", submenu: editorItems });
  items.push({ id: "copy-path", action: "copy", label: "Copy path", value: target.path, separatorBefore: true });
  if (relative) items.push({ id: "copy-relative-path", action: "copy", label: "Copy relative path", value: relative });
  if (canAddToMessage) items.push({ id: "add-to-message", action: "add-to-message", label: "Add to message", value: target.path });
  return items;
}

export function fileLinkMenuItems(text, target) {
  const copy = { id: "copy-path", action: "copy", label: "Copy path", value: target?.path || text };
  if (!target?.exists) return [copy];
  return [
    { id: "open", action: "open", label: target.kind === "dir" ? "Open in Finder" : "Open in default app" },
    { id: "reveal", action: "reveal", label: "Show in Finder" },
    { ...copy, separatorBefore: true },
  ];
}
