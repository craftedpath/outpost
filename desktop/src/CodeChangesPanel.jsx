import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowsClockwise, ArrowUUpLeft, CaretDown, CaretRight, Check, FolderOpen, GitBranch, GitDiff, Warning } from "@phosphor-icons/react";
import { getFiletypeFromFileName, preloadHighlighter } from "@pierre/diffs";
import { PatchDiff } from "@pierre/diffs/react";
import { DecisionWindow } from "./DecisionWindow";
import { Button } from "./Button";
import { ContextMenu } from "./ContextMenu";
import { PopupMenu } from "./PopupMenu";
import { openPath } from "./canvasClient";
import { formatBytes } from "./browserPage";
import { codeImageKind } from "./codebaseFilePath";
import { inlineCodeMenuItems } from "./inlineCodeMenu";
import { inlineCodeMenuIcon } from "./inlineCodeMenuIcons";
import { CHANGE_STATUS_LABELS, branchMenuItems, branchName, changeCountLabel, describeBranch, sameChangeFiles } from "./codeChanges";
import { canRevealLocalPaths, gitDiscardChanges, gitDiscardFile, gitDiff, gitListBranches, gitSwitchBranch, inspectLocalPath, listCodeDirectory, listLocalEditors, openLocalPathWith, readCodeFile, readCodeImage, revealLocalPath, writeCodeFile } from "./codeHost";
import { useLiveGitStatus } from "./useLiveGitStatus";
import { defaultExpandedDirs, deletedChangeFiles, folderContainsChanges, gitStatusByPath, mergeExpandedDirs } from "./codeTree";

const DIFF_OPTIONS = {
  theme: "pierre-dark",
  themeType: "dark",
  diffStyle: "unified",
  diffIndicators: "bars",
  hunkSeparators: "line-info",
  overflow: "wrap",
  disableFileHeader: true,
  lineDiffType: "word-alt",
};

const EMPTY_IMAGE = { path: "", dataUrl: "", size: 0, width: 0, height: 0, loading: false, error: "" };

/** The absolute path of `file` inside the codebase folder `root`. */
function codebaseFilePath(root, file) {
  const folder = String(root || "").replace(/\/+$/, "");
  return file && file !== "." ? `${folder}/${file}` : folder;
}

/** Opens a row's menu from the context-menu key or Shift+F10, like a right-click. */
function menuKeyHandler(onMenu, path) {
  return (event) => {
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) onMenu(event, path);
  };
}

export function GitMark({ file }) {
  if (!file?.status) return null;
  return <span className={`code-changes__file-status is-${file.status}`} aria-label={file.status}>{CHANGE_STATUS_LABELS[file.status] || "M"}</span>;
}

function TreeFile({ entry, depth, active, gitFile, onOpen, onMenu }) {
  return (
    <button
      type="button"
      className={`code-changes__tree-item${active ? " is-active" : ""}`}
      style={{ paddingLeft: 20 + depth * 12 }}
      onClick={() => onOpen(entry.path)}
      onContextMenu={(event) => onMenu(event, entry.path)}
      onKeyDown={menuKeyHandler(onMenu, entry.path)}
      aria-haspopup="menu"
      title={entry.path}
    >
      <span className="code-changes__file-name">{entry.name}</span>
      <GitMark file={gitFile} />
    </button>
  );
}

function TreeFolder({
  entry,
  depth,
  expanded,
  listings,
  activePath,
  gitMap,
  gitFiles,
  onToggle,
  onOpenFile,
  onMenu,
}) {
  const open = expanded.has(entry.path);
  const listing = listings[entry.path];
  const dirty = folderContainsChanges(entry.path, gitFiles);
  return (
    <div className="code-changes__tree-branch">
      <button
        type="button"
        className={`code-changes__tree-item${dirty ? " is-dirty" : ""}`}
        style={{ paddingLeft: 8 + depth * 12 }}
        onClick={() => onToggle(entry.path)}
        onContextMenu={(event) => onMenu(event, entry.path)}
        onKeyDown={menuKeyHandler(onMenu, entry.path)}
        aria-expanded={open}
      >
        {open ? <CaretDown size={10} weight="bold" /> : <CaretRight size={10} weight="bold" />}
        <span className="code-changes__file-name">{entry.name}</span>
      </button>
      {open && listing?.entries ? listing.entries.map((child) => (
        child.kind === "dir" ? (
          <TreeFolder
            key={child.path}
            entry={child}
            depth={depth + 1}
            expanded={expanded}
            listings={listings}
            activePath={activePath}
            gitMap={gitMap}
            gitFiles={gitFiles}
            onToggle={onToggle}
            onOpenFile={onOpenFile}
            onMenu={onMenu}
          />
        ) : (
          <TreeFile
            key={child.path}
            entry={child}
            depth={depth + 1}
            active={activePath === child.path}
            gitFile={gitMap.get(child.path)}
            onOpen={onOpenFile}
            onMenu={onMenu}
          />
        )
      )) : null}
    </div>
  );
}

/**
 * One panel, two tabs. `mode="changes"` lists what git sees as changed and
 * opens on the diff; `mode="files"` is the full codebase tree and opens on the
 * editor. Each Files tab is its own instance with its own open file.
 */
export function CodeChangesPanel({ codebase, busy = false, git: gitProp, focusFile = null, mode = "changes", onActivePathChange }) {
  const path = codebase?.workspace || "";
  const localGit = useLiveGitStatus(gitProp ? "" : path);
  const { loading, status, error, code, refresh } = gitProp || localGit;
  const filesRef = useRef([]);
  const files = useMemo(() => {
    const next = status?.files || [];
    if (sameChangeFiles(filesRef.current, next)) return filesRef.current;
    filesRef.current = next;
    return next;
  }, [status]);
  const gitMap = useMemo(() => gitStatusByPath(files), [files]);
  const gitMapRef = useRef(gitMap);
  gitMapRef.current = gitMap;
  const deleted = useMemo(() => deletedChangeFiles(files), [files]);
  const [listings, setListings] = useState({});
  const [expanded, setExpanded] = useState(() => new Set());
  const collapsedByUserRef = useRef(new Set());
  const fileRequestRef = useRef(0);
  const listMode = mode === "files" ? "tree" : "changes";
  const onActivePathChangeRef = useRef(onActivePathChange);
  onActivePathChangeRef.current = onActivePathChange;
  const [activePath, setActivePath] = useState("");
  const [view, setView] = useState("edit");
  const [patch, setPatch] = useState({ path: "", text: "", truncated: false, loading: false });
  const [fileDoc, setFileDoc] = useState({ path: "", contents: "", binary: false, truncated: false, loading: false, error: "" });
  const [drafts, setDrafts] = useState({});
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [discardError, setDiscardError] = useState("");
  const [confirmDiscardFile, setConfirmDiscardFile] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [branches, setBranches] = useState([]);
  const [switchingBranch, setSwitchingBranch] = useState("");
  const [switchError, setSwitchError] = useState("");
  const [imageDoc, setImageDoc] = useState(EMPTY_IMAGE);
  const [imageRevision, setImageRevision] = useState(0);
  const [imageActualSize, setImageActualSize] = useState(false);
  const [rowMenu, setRowMenu] = useState(null);
  const rowMenuRequestRef = useRef(0);
  const currentBranch = branchName(status);

  const loadDir = useCallback(async (dir = ".") => {
    if (!path) return;
    const result = await listCodeDirectory({ path, dir });
    const key = dir === "." ? "." : dir;
    if (!result?.ok) {
      setListings((current) => ({ ...current, [key]: { error: result?.error || "Could not list that folder.", entries: [] } }));
      return;
    }
    setListings((current) => ({ ...current, [result.path || "."]: result }));
  }, [path]);

  const loadOpenFile = useCallback(async (filePath, { silent = false } = {}) => {
    if (!path || !filePath) return;
    const request = ++fileRequestRef.current;
    if (!silent) {
      setFileDoc((current) => (
        current.path === filePath
          ? current
          : { path: filePath, contents: "", binary: false, truncated: false, loading: true, error: "" }
      ));
    }
    const result = await readCodeFile({ path, file: filePath });
    if (request !== fileRequestRef.current) return;
    if (!result?.ok) {
      setFileDoc({ path: filePath, contents: "", binary: false, truncated: false, loading: false, error: result?.error || "Could not read that file." });
      return;
    }
    const next = {
      path: result.path,
      contents: result.contents || "",
      binary: Boolean(result.binary),
      truncated: Boolean(result.truncated),
      loading: false,
      error: "",
    };
    setFileDoc((current) => (
      current.path === next.path
        && current.contents === next.contents
        && current.binary === next.binary
        && current.truncated === next.truncated
        && !current.loading
        && !current.error
        ? current
        : next
    ));
    setDrafts((current) => {
      if (!(filePath in current) || current[filePath] !== next.contents) return current;
      const copy = { ...current };
      delete copy[filePath];
      return copy;
    });
  }, [path]);

  useEffect(() => {
    fileRequestRef.current += 1;
    setConfirmDiscard(false);
    setDiscardError("");
    setSwitchError("");
    setListings({});
    setExpanded(new Set());
    collapsedByUserRef.current = new Set();
    setActivePath("");
    setDrafts({});
    setFileDoc({ path: "", contents: "", binary: false, truncated: false, loading: false, error: "" });
    setImageDoc(EMPTY_IMAGE);
    setRowMenu(null);
    if (path) loadDir(".");
  }, [path]);

  useEffect(() => {
    const wanted = defaultExpandedDirs(files);
    const collapsed = collapsedByUserRef.current;
    setExpanded((current) => mergeExpandedDirs(current, wanted, collapsed));
    wanted.forEach((dir) => {
      if (!collapsed.has(dir)) loadDir(dir);
    });
  }, [files, loadDir]);

  useEffect(() => {
    if (!busy) refresh({ silent: true });
  }, [busy, refresh]);

  useEffect(() => {
    if (!path || mode === "files") return undefined;
    let cancelled = false;
    gitListBranches({ path }).then((result) => {
      if (!cancelled) setBranches(result?.ok ? result.branches || [] : []);
    });
    return () => {
      cancelled = true;
    };
  }, [path, mode, currentBranch]);

  const activeDeleted = gitMap.get(activePath)?.status === "deleted";
  const activeUntracked = Boolean(gitMap.get(activePath)?.untracked);

  useEffect(() => {
    if (!activePath || (view !== "diff" && !activeDeleted)) {
      return undefined;
    }
    let cancelled = false;
    setPatch((current) => (current.path === activePath ? current : { path: activePath, text: "", truncated: false, loading: true }));
    // A PatchDiff mounted before its highlighter is ready stays blank under StrictMode: the second mount takes the first one's empty <pre> for finished code.
    const highlighter = preloadHighlighter({ themes: [DIFF_OPTIONS.theme], langs: [getFiletypeFromFileName(activePath)] }).catch(() => {});
    Promise.all([gitDiff({ path, file: activePath, untracked: activeUntracked }), highlighter]).then(([result]) => {
      if (cancelled) return;
      setPatch({ path: activePath, text: result?.ok ? result.patch || "" : "", truncated: Boolean(result?.truncated), loading: false, error: result?.ok ? "" : result?.error || "" });
    });
    return () => {
      cancelled = true;
    };
  }, [activePath, activeDeleted, activeUntracked, path, view, status?.lastCommit?.hash]);

  const imageKind = codeImageKind(activePath);

  useEffect(() => {
    // Raster images open in the preview, so their bytes are never read as text.
    if (!activePath || activeDeleted || imageKind === "raster") {
      fileRequestRef.current += 1;
      if (!activePath) setFileDoc({ path: "", contents: "", binary: false, truncated: false, loading: false, error: "" });
      return undefined;
    }
    loadOpenFile(activePath);
    return undefined;
  }, [activePath, activeDeleted, imageKind, loadOpenFile]);

  function toggleDir(dir) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(dir)) {
        next.delete(dir);
        collapsedByUserRef.current.add(dir);
      } else {
        next.add(dir);
        collapsedByUserRef.current.delete(dir);
      }
      return next;
    });
    if (!listings[dir]) loadDir(dir);
  }

  const gitFile = gitMap.get(activePath);
  const draft = drafts[activePath];
  const currentContents = draft == null ? fileDoc.contents : draft;
  const dirty = Boolean(activePath) && !fileDoc.binary && !fileDoc.truncated && draft != null && draft !== fileDoc.contents;
  const canDiff = Boolean(gitFile) && imageKind !== "raster";
  const canEdit = imageKind !== "raster" && !(fileDoc.path === activePath && (fileDoc.binary || fileDoc.truncated));
  const stageView = gitFile?.status === "deleted" ? "diff"
    : imageKind === "raster" ? "preview"
    : view === "diff" && canDiff ? "diff"
    : view === "preview" && imageKind ? "preview"
    : "edit";

  useEffect(() => {
    if (!activePath || activeDeleted || stageView !== "preview") return undefined;
    let cancelled = false;
    // Keep the current image on screen while the same file reloads.
    setImageDoc((current) => (current.path === activePath ? { ...current, loading: true } : { ...EMPTY_IMAGE, path: activePath, loading: true }));
    readCodeImage({ path, file: activePath }).then((result) => {
      if (cancelled) return;
      setImageDoc((current) => (result?.ok && result.dataUrl
        ? { ...EMPTY_IMAGE, ...(current.path === activePath && current.dataUrl === result.dataUrl ? current : {}), path: activePath, dataUrl: result.dataUrl, size: result.size || 0, loading: false }
        : { ...EMPTY_IMAGE, path: activePath, error: result?.error || "Could not preview that image." }));
    });
    return () => {
      cancelled = true;
    };
  }, [activePath, activeDeleted, stageView, path, imageRevision, busy]);

  useEffect(() => { setImageActualSize(false); }, [activePath]);

  /** Restores one changed file; drops its unsaved draft and, if it is open, reloads or closes it. */
  async function discardFile(filePath) {
    if (busy || saving || discarding) return;
    setDiscarding(true);
    setDiscardError("");
    try {
      const result = await gitDiscardFile({ path, file: filePath, confirmed: true });
      if (!result?.ok) throw new Error(result?.error || "Could not discard that file.");
      setDrafts((current) => {
        const next = { ...current };
        delete next[filePath];
        return next;
      });
      if (activePath === filePath) {
        fileRequestRef.current += 1;
        setActivePath("");
        setPatch({ path: "", text: "", truncated: false, loading: false });
      }
      setListings({});
      setConfirmDiscardFile("");
      await refresh({ silent: true });
      await loadDir(".");
    } catch (error) {
      setDiscardError(error.message || "Could not discard that file.");
      await refresh({ silent: true });
    } finally {
      setDiscarding(false);
    }
  }

  async function discardChanges() {
    if (busy || saving || discarding) return;
    setDiscarding(true);
    setDiscardError("");
    try {
      const result = await gitDiscardChanges({ path, confirmed: true });
      if (!result?.ok) throw new Error(result?.error || "Could not discard changes.");
      fileRequestRef.current += 1;
      setDrafts({});
      setActivePath("");
      setPatch({ path: "", text: "", truncated: false, loading: false });
      setListings({});
      setConfirmDiscard(false);
      await refresh({ silent: true });
      await loadDir(".");
    } catch (error) {
      setDiscardError(error.message || "Could not discard changes.");
      await refresh({ silent: true });
    } finally {
      setDiscarding(false);
    }
  }

  async function switchBranch(name) {
    if (switchingBranch || busy || saving || discarding) return;
    setSwitchingBranch(name);
    setSwitchError("");
    try {
      const result = await gitSwitchBranch({ path, name });
      if (!result?.ok) throw new Error(result?.error || "Could not switch branches.");
      fileRequestRef.current += 1;
      setActivePath("");
      setPatch({ path: "", text: "", truncated: false, loading: false });
      setListings({});
      await refresh({ silent: true });
      await loadDir(".");
    } catch (error) {
      setSwitchError(error.message || "Could not switch branches.");
    } finally {
      setSwitchingBranch("");
    }
  }

  async function save() {
    if (!dirty || saving) return;
    setSaving(true);
    setSaveError("");
    const result = await writeCodeFile({ path, file: activePath, contents: currentContents });
    setSaving(false);
    if (!result?.ok) {
      setSaveError(result?.error || "Could not save that file.");
      return;
    }
    setFileDoc((current) => ({ ...current, contents: currentContents }));
    if (imageKind) setImageRevision((current) => current + 1);
    setDrafts((current) => {
      const next = { ...current };
      delete next[activePath];
      return next;
    });
    refresh({ silent: true });
  }

  function openFile(filePath, { preferDiff = false } = {}) {
    setActivePath(filePath);
    const kind = codeImageKind(filePath);
    setView(preferDiff && gitMap.get(filePath) && kind !== "raster" ? "diff" : kind ? "preview" : "edit");
    setSaveError("");
  }

  /**
   * Right-click on a tree or change row. The menu matches the one for paths in
   * chat replies (open, Finder, editors, copy) and adds Discard for changed files.
   */
  async function openRowMenu(event, filePath) {
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    const point = event.type === "keydown" ? { x: rect.left + 12, y: rect.bottom + 4 } : { x: event.clientX, y: event.clientY };
    const request = ++rowMenuRequestRef.current;
    const absolute = codebaseFilePath(path, filePath);
    const target = await inspectLocalPath({ path: absolute, root: path });
    const editors = target?.exists ? await listLocalEditors() : [];
    if (request !== rowMenuRequestRef.current) return;
    const items = inlineCodeMenuItems({ text: absolute, target, root: path, editors })
      // A row click already opens the file in Outpost, so Open names the app it uses.
      .map((item) => (item.id === "open" && target?.kind === "file" ? { ...item, label: "Open in default app" } : item));
    if (gitMap.get(filePath)) items.push({ id: "discard", action: "discard", label: "Discard changes", value: filePath, danger: true, separatorBefore: true });
    setRowMenu({ point, target, items });
  }

  function runRowMenuItem(item) {
    const targetPath = rowMenu?.target?.path || "";
    if (item.action === "copy") navigator.clipboard?.writeText(item.value).catch(() => {});
    if (item.action === "open") openPath(targetPath).catch(() => {});
    if (item.action === "reveal") revealLocalPath({ path: targetPath });
    if (item.action === "editor") openLocalPathWith({ path: targetPath, editorId: item.editorId });
    if (item.action === "discard") {
      setDiscardError("");
      setConfirmDiscardFile(item.value);
    }
  }

  function rowMenuItems(items) {
    return items.map((item) => ({
      id: item.id,
      label: item.label,
      icon: inlineCodeMenuIcon(item),
      danger: item.danger,
      disabled: item.action === "discard" && (busy || saving || discarding),
      separatorBefore: item.separatorBefore,
      submenu: item.submenu ? rowMenuItems(item.submenu) : undefined,
      onSelect: () => runRowMenuItem(item),
    }));
  }

  /** Shows the open file in Finder, or opens the codebase folder when no file is open. */
  function showInFinder() {
    if (activePath && !activeDeleted) {
      revealLocalPath({ path: codebaseFilePath(path, activePath), root: path });
      return;
    }
    openPath(path).catch(() => {});
  }

  useEffect(() => {
    const filePath = String(focusFile?.path || "").trim();
    if (!filePath) return;
    openFile(filePath, { preferDiff: mode !== "files" });
  }, [focusFile?.path, focusFile?.at]);

  useEffect(() => { onActivePathChangeRef.current?.(activePath); }, [activePath]);

  if (!path) return <div className="code-changes code-changes--empty"><p>Open a codebase to see its files.</p></div>;

  const rootListing = listings["."];

  return (
    <div className="code-changes" aria-busy={loading || fileDoc.loading || saving}>
      <div className="code-changes__branch">
        {mode === "files" ? <FolderOpen size={14} weight="bold" aria-hidden="true" /> : <GitBranch size={14} weight="bold" aria-hidden="true" />}
        {mode !== "files" && status && branches.length ? (
          <PopupMenu
            label="Switch branch"
            portal
            placement="bottom-start"
            surfaceClassName="code-changes__branch-menu"
            items={branchMenuItems({ branches, current: currentBranch, dirty: files.length > 0 || Object.keys(drafts).length > 0 }).map((row) => ({
              id: row.id,
              label: row.note || row.name,
              icon: row.note ? Warning : row.current ? Check : GitBranch,
              disabled: row.disabled || Boolean(switchingBranch),
              onSelect: () => switchBranch(row.name),
            }))}
            trigger={(props) => (
              <button {...props} type="button" className="code-changes__branch-switch" disabled={Boolean(switchingBranch) || busy} title={`On ${currentBranch || "no branch"}. Switch branch`}>
                <strong>{switchingBranch ? `Switching to ${switchingBranch}…` : describeBranch(status)}</strong>
                <CaretDown size={12} weight="bold" aria-hidden="true" />
              </button>
            )}
          />
        ) : (
          <strong title={path}>{mode === "files" ? (codebase?.name || "Codebase") : status ? describeBranch(status) : loading ? "Reading repository…" : codebase?.name || "Codebase"}</strong>
        )}
        {/* Discard all sits with the count it acts on and hides when there is nothing to discard; a hairline keeps Refresh apart at the edge. */}
        {mode !== "files" && (
          <span className="code-changes__group">
            <span className="code-changes__count">{status ? changeCountLabel(files.length) : "Changes"}</span>
            {files.length > 0 && (
              <button type="button" className="icon-button code-changes__action code-changes__discard" aria-label="Discard all changes" disabled={loading || busy || saving || discarding} onClick={() => { setDiscardError(""); setConfirmDiscard(true); }}>
                <ArrowUUpLeft size={16} aria-hidden="true" />
                <span className="workspace-header__action-label" aria-hidden="true">Discard all changes</span>
              </button>
            )}
          </span>
        )}
        {mode !== "files" && <span className="code-changes__divider" aria-hidden="true" />}
        <button type="button" className="icon-button code-changes__action code-changes__refresh" onClick={() => { refresh(); loadDir("."); if (activePath && !activeDeleted) loadOpenFile(activePath, { silent: true }); setImageRevision((current) => current + 1); }} aria-label={mode === "files" ? "Refresh files" : "Refresh changes"} disabled={loading}>
          <ArrowsClockwise size={16} aria-hidden="true" />
          <span className="workspace-header__action-label" aria-hidden="true">{mode === "files" ? "Refresh files" : "Refresh changes"}</span>
        </button>
        {canRevealLocalPaths() && (
          <button type="button" className="icon-button code-changes__action code-changes__finder" aria-label="Show in Finder" onClick={showInFinder}>
            <FolderOpen size={16} aria-hidden="true" />
            <span className="workspace-header__action-label" aria-hidden="true">Show in Finder</span>
          </button>
        )}
      </div>
      <ContextMenu
        label="File actions"
        point={rowMenu?.point || null}
        items={rowMenu ? rowMenuItems(rowMenu.items) : []}
        onRequestClose={() => setRowMenu(null)}
      />
      {confirmDiscard && <DecisionWindow title="Discard all uncommitted changes?" label="Discard changes" busy={discarding} error={discardError} onDismiss={() => setConfirmDiscard(false)} options={[
        { key: "A", label: "Cancel", onClick: () => setConfirmDiscard(false) },
        { key: "B", label: "Discard all changes", busyLabel: "Discarding…", danger: true, onClick: discardChanges },
      ]}><p>This permanently discards staged and unstaged edits and deletes new, untracked files in {codebase?.name || path}. Unsaved editor drafts are cleared too. Commits, ignored files, and nested repositories are kept. This cannot be undone.</p></DecisionWindow>}
      {confirmDiscardFile && <DecisionWindow title={`Discard changes to ${confirmDiscardFile}?`} label="Discard file changes" busy={discarding} error={discardError} onDismiss={() => setConfirmDiscardFile("")} options={[
        { key: "A", label: "Cancel", onClick: () => setConfirmDiscardFile("") },
        { key: "B", label: "Discard changes", busyLabel: "Discarding…", danger: true, onClick: () => discardFile(confirmDiscardFile) },
      ]}><p>{files.find((file) => file.path === confirmDiscardFile)?.status === "untracked" ? "This deletes the new file." : "This restores the file to its last commit."} Its unsaved draft is cleared too. Other files are not touched. This cannot be undone.</p></DecisionWindow>}
      {switchError && !error ? (
        <div className="code-changes__error" role="alert">
          <p>{switchError}</p>
        </div>
      ) : null}
      {error ? (
        <div className="code-changes__error" role="alert">
          <p>{error}</p>
          {code === "NOT_A_REPO" && <p className="code-changes__hint">Run <code>git init</code> in this folder to start tracking changes.</p>}
        </div>
      ) : null}
      <div className="code-changes__split">
        <div className="code-changes__tree" aria-label={listMode === "changes" ? "Changed files" : "Codebase files"}>
          {listMode === "changes" ? (
            loading && !files.length ? <p className="code-changes__clean">Reading changes…</p>
              : !files.length ? <p className="code-changes__clean">No changes</p>
              : files.map((file) => (
                <div key={file.path} className="code-changes__row">
                  <button
                    type="button"
                    className={`code-changes__tree-item is-path${file.status === "deleted" ? " is-deleted" : ""}${activePath === file.path ? " is-active" : ""}`}
                    onClick={() => openFile(file.path, { preferDiff: true })}
                    onContextMenu={(event) => openRowMenu(event, file.path)}
                    onKeyDown={menuKeyHandler(openRowMenu, file.path)}
                    aria-haspopup="menu"
                    title={file.path}
                  >
                    <span className="code-changes__file-name">{file.path}</span>
                    <GitMark file={file} />
                  </button>
                  {/* Most discards are one file, so each row offers its own on hover. */}
                  <button type="button" className="icon-button code-changes__action code-changes__file-discard" aria-label={`Discard changes to ${file.path}`} disabled={busy || saving || discarding} onClick={() => { setDiscardError(""); setConfirmDiscardFile(file.path); }}>
                    <ArrowUUpLeft size={14} aria-hidden="true" />
                    <span className="workspace-header__action-label" aria-hidden="true">Discard changes</span>
                  </button>
                </div>
              ))
          ) : (
            <>
              {deleted.map((file) => (
                <button
                  key={`deleted:${file.path}`}
                  type="button"
                  className={`code-changes__tree-item is-path is-deleted${activePath === file.path ? " is-active" : ""}`}
                  onClick={() => openFile(file.path)}
                  onContextMenu={(event) => openRowMenu(event, file.path)}
                  onKeyDown={menuKeyHandler(openRowMenu, file.path)}
                  aria-haspopup="menu"
                  title={file.path}
                >
                  <span className="code-changes__file-name">{file.path}</span>
                  <GitMark file={file} />
                </button>
              ))}
              {rootListing?.error ? <p className="code-changes__clean">{rootListing.error}</p> : null}
              {(rootListing?.entries || []).map((entry) => (
                entry.kind === "dir" ? (
                  <TreeFolder
                    key={entry.path}
                    entry={entry}
                    depth={0}
                    expanded={expanded}
                    listings={listings}
                    activePath={activePath}
                    gitMap={gitMap}
                    gitFiles={files}
                    onToggle={toggleDir}
                    onOpenFile={openFile}
                    onMenu={openRowMenu}
                  />
                ) : (
                  <TreeFile
                    key={entry.path}
                    entry={entry}
                    depth={0}
                    active={activePath === entry.path}
                    gitFile={gitMap.get(entry.path)}
                    onOpen={openFile}
                    onMenu={openRowMenu}
                  />
                )
              ))}
              {!rootListing && <p className="code-changes__clean">Reading files…</p>}
            </>
          )}
        </div>
        <div className="code-changes__stage">
          {activePath ? (
            <div className="code-changes__stage-bar">
              <strong title={activePath}>{activePath}{dirty ? " · unsaved" : ""}</strong>
              <div className="code-changes__stage-actions">
                {canDiff ? (
                  <button type="button" className={`code-changes__view${stageView === "diff" ? " is-active" : ""}`} onClick={() => setView("diff")}>Diff</button>
                ) : null}
                {imageKind === "svg" && gitFile?.status !== "deleted" ? (
                  <button type="button" className={`code-changes__view${stageView === "preview" ? " is-active" : ""}`} onClick={() => setView("preview")}>Preview</button>
                ) : null}
                {gitFile?.status !== "deleted" && canEdit ? (
                  <button type="button" className={`code-changes__view${stageView === "edit" ? " is-active" : ""}`} onClick={() => setView("edit")}>Edit</button>
                ) : null}
                {canEdit ? <Button type="button" size="sm" disabled={!dirty || saving} onClick={save}>{saving ? "Saving…" : "Save"}</Button> : null}
              </div>
            </div>
          ) : null}
          {saveError ? <p className="code-changes__status is-error" role="alert">{saveError}</p> : null}
          {stageView === "diff" && activePath ? (
            <div className="code-changes__diff" aria-label={`Diff for ${activePath}`} aria-busy={patch.loading}>
              {patch.text ? (
                <PatchDiff key={`${patch.path}:${status?.lastCommit?.hash || ""}`} patch={patch.text} options={DIFF_OPTIONS} disableWorkerPool />
              ) : !patch.loading ? (
                <p className="code-changes__diff-empty">{patch.error || "No textual diff for this file."}</p>
              ) : null}
              {patch.truncated && <p className="code-changes__diff-empty">Diff truncated for display.</p>}
            </div>
          ) : stageView === "preview" && activePath ? (
            <div className="code-changes__preview" aria-label={`Preview of ${activePath}`} aria-busy={imageDoc.loading}>
              {imageDoc.path === activePath && imageDoc.dataUrl ? (
                <>
                  <button
                    type="button"
                    className={`code-changes__preview-canvas${imageActualSize ? " is-actual" : ""}`}
                    aria-label={imageActualSize ? "Fit image to pane" : "Show image at actual size"}
                    onClick={() => setImageActualSize((current) => !current)}
                  >
                    <img
                      src={imageDoc.dataUrl}
                      alt=""
                      onLoad={(event) => {
                        const { naturalWidth: width, naturalHeight: height } = event.currentTarget;
                        setImageDoc((current) => (current.path === activePath ? { ...current, width, height } : current));
                      }}
                    />
                  </button>
                  <p className="code-changes__preview-meta">
                    {[imageDoc.width && imageDoc.height ? `${imageDoc.width} × ${imageDoc.height}` : "", imageDoc.size ? formatBytes(imageDoc.size) : "", imageActualSize ? "Actual size" : "Fit"].filter(Boolean).join(" · ")}
                  </p>
                </>
              ) : imageDoc.path === activePath && imageDoc.error ? (
                <p className="code-changes__diff-empty">{imageDoc.error}</p>
              ) : <p className="code-changes__diff-empty">Opening…</p>}
            </div>
          ) : activePath ? (
            fileDoc.loading && currentContents === "" ? <p className="code-changes__diff-empty">Opening…</p>
              : fileDoc.error ? <p className="code-changes__diff-empty">{fileDoc.error}</p>
              : fileDoc.binary ? (
                <div className="code-changes__empty">
                  <strong>No preview for this file</strong>
                  <p>Outpost can't show this file type. Open it in its default app instead.</p>
                  <div className="code-changes__empty-actions">
                    <Button type="button" size="sm" onClick={() => openPath(codebaseFilePath(path, activePath)).catch(() => {})}>Open in default app</Button>
                    {canRevealLocalPaths() && <Button type="button" size="sm" variant="ghost" onClick={showInFinder}>Show in Finder</Button>}
                  </div>
                </div>
              )
              : fileDoc.truncated ? <p className="code-changes__diff-empty">This file is too large to edit here.</p>
              : (
                <textarea
                  className="code-changes__editor"
                  value={currentContents}
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                  aria-label={`Edit ${activePath}`}
                  onChange={(event) => {
                    const next = event.target.value;
                    setDrafts((current) => {
                      if (next === fileDoc.contents) {
                        if (!(activePath in current)) return current;
                        const copy = { ...current };
                        delete copy[activePath];
                        return copy;
                      }
                      return { ...current, [activePath]: next };
                    });
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "s" && (event.metaKey || event.ctrlKey)) {
                      event.preventDefault();
                      save();
                    }
                  }}
                />
              )
          ) : (
            <div className="code-changes__empty">
              {mode === "files" ? <FolderOpen size={28} aria-hidden="true" /> : <GitDiff size={28} aria-hidden="true" />}
              <strong>{mode === "files" ? "Open a file" : "Review a file"}</strong>
              <p>{mode === "files" ? "Choose a file to read or edit it." : "Choose a changed file to review its diff or edit it."}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
