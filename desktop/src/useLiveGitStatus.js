import { useCallback, useEffect, useRef, useState } from "react";
import { sameGitStatus } from "./codeChanges";
import { canWatchGit, gitStatus, onGitStatusChanged, watchGit } from "./codeHost";

function sameCodebasePath(left, right) {
  return String(left || "").replace(/\/+$/, "") === String(right || "").replace(/\/+$/, "");
}

function applyGitResult(result) {
  if (!result?.ok) {
    return { loading: false, status: null, error: result?.error || "Could not read git status.", code: result?.code || "" };
  }
  return { loading: false, status: result, error: "", code: "" };
}

/**
 * Live git status for the selected codebase. Prefers the main-process folder
 * watcher so the header +/- and Changes panel stay in sync without polling.
 * `path` names the folder the current status belongs to, since the previous
 * folder's status stays until the new one arrives.
 */
export function useLiveGitStatus(path) {
  const [state, setState] = useState({ loading: Boolean(path), status: null, error: "" });
  const requestRef = useRef(0);
  const apply = useCallback((result, statusPath) => {
    setState((current) => {
      const next = { ...applyGitResult(result), path: statusPath };
      if (
        current.path === next.path
        && current.loading === next.loading
        && current.error === next.error
        && (current.code || "") === (next.code || "")
        && sameGitStatus(current.status, next.status)
      ) {
        return current;
      }
      return next;
    });
  }, []);
  const refresh = useCallback(async ({ silent = false } = {}) => {
    if (!path) return;
    const request = ++requestRef.current;
    if (!silent) setState((current) => ({ ...current, loading: true }));
    const result = await gitStatus({ path });
    if (request !== requestRef.current) return;
    apply(result, path);
  }, [path, apply]);
  useEffect(() => {
    if (!path) {
      setState({ loading: false, status: null, error: "", code: "" });
      return undefined;
    }
    let cancelled = false;
    if (canWatchGit()) {
      setState((current) => ({ ...current, loading: true }));
      watchGit({ path });
      const unsubscribe = onGitStatusChanged((payload) => {
        if (cancelled) return;
        if (payload?.path && !sameCodebasePath(payload.path, path)) return;
        apply(payload, path);
      });
      const onVisible = () => {
        if (document.visibilityState === "visible") refresh({ silent: true });
      };
      document.addEventListener("visibilitychange", onVisible);
      window.addEventListener("focus", onVisible);
      return () => {
        cancelled = true;
        unsubscribe?.();
        watchGit({ path: "" });
        document.removeEventListener("visibilitychange", onVisible);
        window.removeEventListener("focus", onVisible);
      };
    }
    refresh();
    const timer = setInterval(() => refresh({ silent: true }), 1500);
    return () => clearInterval(timer);
  }, [path, apply, refresh]);
  return { ...state, refresh };
}
