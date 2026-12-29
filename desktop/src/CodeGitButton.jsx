import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CaretDown, Check, GitBranch, GitCommit, GitDiff, GitMerge, MagnifyingGlass, Plus, Trash } from "@phosphor-icons/react";
import { codeGitActionEnabled, codeGitMenuCommitActions, resolveCodeGitAction } from "./codeGitActions";
import { branchName, branchSearchRows, newBranchName } from "./codeChanges";
import { gitCreateBranch, gitListBranches, gitSwitchBranch } from "./codeHost";

function syncLabel(branch = {}) {
  return [branch.ahead ? `↑${branch.ahead}` : "", branch.behind ? `↓${branch.behind}` : ""].filter(Boolean).join(" ");
}

/** "2 commits", "3 files", or both: what merging the thread's branch would land. */
function mergeCountLabel({ ahead = 0, changes = 0 } = {}) {
  return [ahead ? `${ahead} commit${ahead === 1 ? "" : "s"}` : "", changes ? `${changes} file${changes === 1 ? "" : "s"}` : ""].filter(Boolean).join(", ");
}

function fileCountLabel(count) {
  return count ? `${count} file${count === 1 ? "" : "s"}` : "";
}

function ChangeStats({ stats, className = "workspace-header__change-stats" }) {
  if (!stats) return null;
  return (
    <span className={className}>
      {stats.insertions > 0 && <span className="is-plus">+{stats.insertions}</span>}
      {stats.deletions > 0 && <span className="is-minus">-{stats.deletions}</span>}
    </span>
  );
}

/**
 * The Code header's one Git control (Branch pill, chosen at `/__qa/git-button`).
 * The pill names the branch and its +/-; its menu holds View changes, the commit
 * actions with the last one used first, and the branch list, whose search field
 * also creates a branch. `variant="strip"` is the smaller pill above the
 * composer that stands in for the header while a narrow chat folds it; its
 * menu opens upward.
 *
 * A thread on its own branch (`worktree`) gets Merge into its base as the lead
 * action, and Discard branch in place of the branch switcher: the thread owns
 * that branch, and it ends only by merging or discarding.
 */
export function CodeGitButton({
  path = "",
  status = null,
  changeStats = null,
  changesOpen = false,
  actionId,
  busy = false,
  busyText = "",
  worktree = null,
  worktreeStatus = null,
  onMerge,
  onDiscardBranch,
  error = "",
  notice = "",
  onToggleChanges,
  onRun,
  onBranchChanged,
  runKeyshortcuts = "",
  variant = "header",
}) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState(null);
  const [query, setQuery] = useState("");
  const [branches, setBranches] = useState([]);
  const [branchBusy, setBranchBusy] = useState("");
  const [branchError, setBranchError] = useState("");
  const [discardArmed, setDiscardArmed] = useState(false);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);

  const branch = status?.branch || {};
  const current = branchName(status);
  const files = Array.isArray(status?.files) ? status.files : [];
  const dirty = files.length > 0;
  const action = resolveCodeGitAction(actionId);
  const rows = branchSearchRows({ branches, current, query, dirty });
  const creatable = newBranchName(query, branches);
  const sync = syncLabel(worktree && worktreeStatus ? worktreeStatus : branch);
  const mergeMeta = !worktreeStatus ? "" : worktreeStatus.state === "conflicts" ? "Conflicts" : worktreeStatus.state === "clean" ? "Nothing yet" : mergeCountLabel(worktreeStatus);
  const busyLabel = busy ? busyText || action.busy : branchBusy ? `Switching to ${branchBusy}…` : "";
  const summary = [current ? `On ${current}` : "", changeStats ? `+${changeStats.insertions} -${changeStats.deletions}` : ""].filter(Boolean).join(" · ");

  function close({ focusTrigger = false } = {}) {
    setOpen(false);
    if (focusTrigger) triggerRef.current?.focus();
  }

  useLayoutEffect(() => {
    if (!open) return undefined;
    const place = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const right = Math.max(8, window.innerWidth - rect.right);
      setPosition(variant === "strip" ? { bottom: window.innerHeight - rect.top + 6, right } : { top: rect.bottom + 6, right });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open, variant]);

  useEffect(() => {
    if (!open) return undefined;
    setQuery("");
    setBranchError("");
    setDiscardArmed(false);
    menuRef.current?.querySelector('[role="menuitem"]:not(:disabled)')?.focus();
    let cancelled = false;
    if (path && !worktree) {
      gitListBranches({ path }).then((result) => {
        if (!cancelled) setBranches(result?.ok ? result.branches || [] : []);
      });
    }
    const outside = (event) => {
      if (!triggerRef.current?.contains(event.target) && !menuRef.current?.contains(event.target)) setOpen(false);
    };
    const escape = (event) => {
      if (event.key === "Escape") close({ focusTrigger: true });
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      cancelled = true;
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open, path]);

  function moveFocus(event) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const stops = [...(menuRef.current?.querySelectorAll('[role="menuitem"]:not(:disabled), input') || [])];
    if (!stops.length) return;
    event.preventDefault();
    const index = stops.indexOf(document.activeElement);
    const step = event.key === "ArrowDown" ? 1 : -1;
    stops[(index + step + stops.length) % stops.length]?.focus();
  }

  function run(id) {
    close({ focusTrigger: true });
    onRun(id);
  }

  async function changeBranch(name, { create = false } = {}) {
    if (!path || branchBusy) return;
    setBranchBusy(name);
    setBranchError("");
    try {
      const result = create ? await gitCreateBranch({ path, name }) : await gitSwitchBranch({ path, name });
      if (!result?.ok) throw new Error(result?.error || (create ? "Could not create a branch." : "Could not switch branches."));
      close({ focusTrigger: true });
      await onBranchChanged?.();
    } catch (failure) {
      setBranchError(failure.message || "Git could not change branches.");
    } finally {
      setBranchBusy("");
    }
  }

  const menu = open && position ? createPortal(
    <div
      ref={menuRef}
      className={`popup-surface code-git-menu${variant === "strip" ? " is-above" : ""}`}
      role="menu"
      aria-label="Git"
      style={position}
      onKeyDown={moveFocus}
    >
      <button
        type="button"
        role="menuitem"
        className="code-git-menu__item"
        onClick={() => { close(); onToggleChanges(); }}
      >
        <GitDiff size={16} aria-hidden="true" />
        <span>{changesOpen ? "Hide changes" : "View changes"}</span>
        <span className="code-git-menu__meta">
          {dirty ? <><ChangeStats stats={changeStats} className="code-git-menu__stats" /><span>{fileCountLabel(files.length)}</span></> : "No changes"}
        </span>
      </button>

      {worktree && (
        <>
          <div className="code-git-menu__rule" />
          <button
            type="button"
            role="menuitem"
            className="code-git-menu__item is-primary"
            disabled={busy || !worktreeStatus || worktreeStatus.state === "clean"}
            title={worktreeStatus?.state === "conflicts" ? `Resolve the conflicts with ${worktree.base} first` : undefined}
            onClick={() => { close({ focusTrigger: true }); onMerge?.(); }}
          >
            <GitMerge size={16} weight="bold" aria-hidden="true" />
            <span>Merge into {worktree.base}</span>
            <span className="code-git-menu__meta">{mergeMeta}</span>
          </button>
        </>
      )}

      <div className="code-git-menu__rule" />
      {[action, ...codeGitMenuCommitActions(action.id)].map((item, index) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          className={`code-git-menu__item${index === 0 && !worktree ? " is-primary" : ""}`}
          disabled={busy || !codeGitActionEnabled(item.id, status)}
          onClick={() => run(item.id)}
          {...(item.id === "commit-push" && runKeyshortcuts ? { "aria-keyshortcuts": runKeyshortcuts } : {})}
        >
          {index === 0 ? <GitCommit size={16} weight="bold" aria-hidden="true" /> : <span aria-hidden="true" />}
          <span>{item.label}</span>
          {item.id === "commit-push" && runKeyshortcuts && <kbd className="code-git-menu__meta">⌘P</kbd>}
        </button>
      ))}

      <div className="code-git-menu__rule" />
      {worktree ? (
        <>
          <div className="code-git-menu__section">
            <span>Branch</span>
            <span className="code-git-menu__hint">From {worktree.base}</span>
          </div>
          <button
            type="button"
            role="menuitem"
            className="code-git-menu__item code-git-menu__discard"
            disabled={busy}
            onClick={() => {
              if (!discardArmed) return setDiscardArmed(true);
              close({ focusTrigger: true });
              onDiscardBranch?.();
            }}
          >
            <Trash size={14} aria-hidden="true" />
            <span>{discardArmed ? "Click again to discard" : "Discard branch"}</span>
            {discardArmed && worktreeStatus?.state === "ready" && <span className="code-git-menu__meta">{mergeCountLabel(worktreeStatus)} lost</span>}
          </button>
        </>
      ) : (
        <>
          <div className="code-git-menu__section">
            <span>Branch</span>
            {dirty && <span className="code-git-menu__hint">Commit to switch</span>}
          </div>
          <label className="code-git-menu__search">
            <MagnifyingGlass size={14} aria-hidden="true" />
            <input
              type="text"
              value={query}
              placeholder="Switch or create a branch"
              aria-label="Find or create a branch"
              spellCheck={false}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && creatable) {
                  event.preventDefault();
                  changeBranch(creatable, { create: true });
                }
              }}
            />
          </label>
          {branchError && <p className="code-git-menu__error" role="alert">{branchError}</p>}
          <div className="code-git-menu__branches">
            {rows.map((row) => (
              <button
                key={row.name}
                type="button"
                role="menuitem"
                className={`code-git-menu__item code-git-menu__branch${row.current ? " is-current" : ""}`}
                disabled={row.disabled || Boolean(branchBusy)}
                title={dirty && !row.current ? "Commit or discard your changes to switch branches" : undefined}
                onClick={() => changeBranch(row.name)}
              >
                {row.current ? <Check size={14} weight="bold" aria-hidden="true" /> : <GitBranch size={14} aria-hidden="true" />}
                <span>{row.name}</span>
              </button>
            ))}
            {!rows.length && !creatable && <p className="code-git-menu__empty">{query.trim() ? "No branches match" : "No other branches"}</p>}
            {creatable && (
              <button
                type="button"
                role="menuitem"
                className="code-git-menu__item code-git-menu__branch"
                disabled={Boolean(branchBusy)}
                onClick={() => changeBranch(creatable, { create: true })}
              >
                <Plus size={14} weight="bold" aria-hidden="true" />
                <span>Create <strong>{creatable}</strong>{dirty ? " and move changes" : ""}</span>
              </button>
            )}
          </div>
        </>
      )}
    </div>,
    document.body,
  ) : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`${variant === "strip" ? "code-git-strip__git" : "icon-button workspace-header__git"}${open ? " is-open" : ""}${changesOpen ? " is-active" : ""}${busyLabel ? " is-busy" : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={["Git", summary].filter(Boolean).join(": ")}
        title={error || notice || summary || "Git"}
        onClick={() => setOpen((value) => !value)}
      >
        <GitBranch size={variant === "strip" ? 14 : 16} weight="bold" aria-hidden="true" />
        <span className="workspace-header__git-name">{busyLabel || current || "No branch"}</span>
        <ChangeStats stats={changeStats} />
        {!changeStats && sync && <span className="workspace-header__git-sync">{sync}</span>}
        <CaretDown size={12} weight="bold" className="workspace-header__git-caret" aria-hidden="true" />
      </button>
      {menu}
    </>
  );
}
