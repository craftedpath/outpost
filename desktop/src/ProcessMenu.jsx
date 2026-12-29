import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Cpu, Moon, X } from "@phosphor-icons/react";
import { MotionPresence } from "./Motion";
import { PopupSurface } from "./PopupSurface";
import { smartPopupPosition } from "./popupPlacement";
import { listNodeProcesses, quitNodeProcess } from "./codeHost";
import {
  PROCESS_POLL_CLOSED_MS,
  PROCESS_POLL_OPEN_MS,
  formatBytes,
  formatPercent,
  formatUptime,
  cpuMeterPeak,
  groupProcesses,
  meterWidth,
  outpostUsage,
  outpostUsageLabel,
  processLoad,
  HEAVY_CPU_PERCENT,
  processFolderLabel,
  processSummaryLabel,
  quittableProcesses,
  splitProcessName,
  userTotals,
} from "./codeProcesses";

function gpuTitle(snapshot) {
  if (!snapshot) return "GPU";
  const node = `Your Node processes ${formatPercent(userTotals(snapshot.processes).gpu)}`;
  return snapshot.gpuUtilization != null ? `Whole GPU ${snapshot.gpuUtilization}% · ${node}` : node;
}

const PANEL_MAX_HEIGHT = 460;
const HOVER_OPEN_MS = 120;
const HOVER_CLOSE_MS = 220;

/** The panel while none of your processes run: a dim moon rocking among twinkling stars. */
function IdleMoon() {
  return (
    <div className="code-process-menu__idle">
      <span className="code-process-menu__moon" aria-hidden="true">
        <Moon size={28} weight="fill" />
        <span className="code-process-menu__star" />
        <span className="code-process-menu__star" />
        <span className="code-process-menu__star" />
      </span>
      <p>All quiet</p>
    </div>
  );
}

/**
 * The process widget at the right of the sidebar's foot, opposite Settings. It shows
 * the CPU, GPU, and memory your Node processes use: the open codebase's first,
 * then everything else, with Outpost's own as one footer line. Each row's
 * background fills with its CPU load, red when hot. The icon is always
 * there: muted with no dot while nothing of yours runs, when its panel shows a
 * fixed-size "All quiet" moon. When the first process starts a green dot pops
 * in with one ping; it turns red when one is hot. Hovering the icon opens the
 * panel; clicking toggles it for keyboard and touch. */
export function ProcessMenu({ codebase = "" }) {
  const [open, setOpen] = useState(false);
  const [snapshot, setSnapshot] = useState(null);
  const [error, setError] = useState("");
  const [quitting, setQuitting] = useState(() => new Set());
  const [stubborn, setStubborn] = useState(() => new Set());
  const [position, setPosition] = useState(null);
  const triggerRef = useRef(null);
  const surfaceRef = useRef(null);
  const hoverTimer = useRef(0);

  /** Hover opens the panel after a beat and closes it after a grace period, so the pointer can cross into it. */
  function hoverOpen() {
    window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => setOpen(true), HOVER_OPEN_MS);
  }

  function hoverClose() {
    window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => setOpen(false), HOVER_CLOSE_MS);
  }

  function holdOpen() {
    window.clearTimeout(hoverTimer.current);
  }

  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);

  const refresh = useCallback(async () => {
    // GPU is only shown in the open menu, and reading it is the costly part.
    const result = await listNodeProcesses({ path: codebase, gpu: open });
    if (result?.ok === false) {
      setError(result.error || "Could not read processes.");
      return;
    }
    setError("");
    setSnapshot(result);
  }, [codebase, open]);

  useEffect(() => {
    let cancelled = false;
    let timer = 0;
    async function tick() {
      if (open || (document.visibilityState === "visible" && document.hasFocus())) await refresh();
      if (!cancelled) timer = window.setTimeout(tick, open ? PROCESS_POLL_OPEN_MS : PROCESS_POLL_CLOSED_MS);
    }
    tick();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, refresh]);

  useEffect(() => {
    if (!open) return undefined;
    function closeOutside(event) {
      if (!triggerRef.current?.contains(event.target) && !surfaceRef.current?.contains(event.target)) setOpen(false);
    }
    function closeOnEscape(event) {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    }
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  const groups = groupProcesses(snapshot?.processes, codebase);

  useLayoutEffect(() => {
    if (!open) return undefined;
    function place() {
      const rect = triggerRef.current?.getBoundingClientRect();
      const surface = surfaceRef.current;
      if (!rect || !surface) return;
      setPosition(smartPopupPosition(rect, { width: surface.offsetWidth, height: surface.scrollHeight }, {
        placement: "top-start",
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        maxHeight: PANEL_MAX_HEIGHT,
      }));
    }
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open, snapshot?.processes?.length]);

  function mark(setter, pids, on) {
    setter((current) => {
      const next = new Set(current);
      for (const pid of pids) {
        if (on) next.add(pid);
        else next.delete(pid);
      }
      return next;
    });
  }

  async function quit(items, { force = false } = {}) {
    const pids = items.map((item) => item.pid);
    mark(setQuitting, pids, true);
    const results = await Promise.all(items.map((item) => quitNodeProcess({ pid: item.pid, force: force || stubborn.has(item.pid) })));
    mark(setQuitting, pids, false);
    const failed = results.find((result) => result?.ok === false);
    setError(failed ? failed.error : "");
    mark(setStubborn, results.filter((result) => result?.stillRunning).map((result) => result.pid), true);
    mark(setStubborn, results.filter((result) => result?.quit).map((result) => result.pid), false);
    await refresh();
  }

  const userProcesses = (snapshot?.processes || []).filter((item) => !item.internal);
  const hasProcesses = userProcesses.length > 0;
  const processState = !hasProcesses ? "idle" : userProcesses.some((item) => item.cpu >= HEAVY_CPU_PERCENT) ? "hot" : "live";
  const isIdle = Boolean(snapshot) && !error && !hasProcesses;
  const [wakeCount, setWakeCount] = useState(0);

  // Each time your first process starts, the dot remounts so it pops in and pings again.
  useEffect(() => {
    if (hasProcesses) setWakeCount((current) => current + 1);
  }, [hasProcesses]);
  const totals = snapshot ? userTotals(snapshot.processes) : null;
  const outpost = outpostUsageLabel(outpostUsage(snapshot?.processes));
  const peak = cpuMeterPeak(snapshot?.processes);

  const panel = (
    <MotionPresence exitToken="--dropdown-close-dur">{open && (
      <PopupSurface
        ref={surfaceRef}
        className={`popup-menu__surface is-portaled code-process-menu${isIdle ? " is-idle" : ""}`}
        role="dialog"
        aria-label={isIdle ? "Node processes: nothing running" : "Node processes"}
        onRequestClose={() => setOpen(false)}
        onPointerEnter={holdOpen}
        onPointerLeave={hoverClose}
        style={position || { visibility: "hidden" }}
      >
        {isIdle ? <IdleMoon /> : <>
        <div className="code-process-menu__totals">
          <span>CPU <strong>{totals ? formatPercent(totals.cpu) : "–"}</strong></span>
          <span>Mem <strong>{totals ? formatBytes(totals.memoryBytes) : "–"}</strong></span>
          <span title={gpuTitle(snapshot)}>GPU <strong>{snapshot?.gpuUtilization != null ? `${snapshot.gpuUtilization}%` : totals ? formatPercent(totals.gpu) : "–"}</strong></span>
        </div>
        {(groups.length > 0 || !snapshot || error) && <div className="code-process-menu__list">
          {groups.map((group) => {
            const quittable = quittableProcesses(group.entries);
            return (
              <section key={group.id} className="code-process-menu__group" aria-label={group.label}>
                <header className="code-process-menu__heading">
                  <strong>{group.label}<span>{group.entries.length}</span></strong>
                  {group.id === "codebase" && quittable.length > 1 && (
                    <button type="button" className="code-process-menu__text-action" onClick={(event) => quit(quittable, { force: event.altKey })}>Quit all</button>
                  )}
                </header>
                {group.entries.map((item) => {
                  const isQuitting = quitting.has(item.pid);
                  const needsForce = stubborn.has(item.pid);
                  const folder = processFolderLabel(item.cwd, codebase);
                  const { tool, args } = splitProcessName(item.name);
                  return (
                    <div
                      key={item.pid}
                      className={`code-process-menu__row${isQuitting ? " is-quitting" : ""}`}
                      data-load={processLoad(item.cpu)}
                      style={{ "--cpu-fill": `${meterWidth(item.cpu, peak)}%` }}
                      title={[`${tool}${args ? ` ${args}` : ""}`, item.cwd, `up ${formatUptime(item.elapsedSeconds)} · pid ${item.pid}`].filter(Boolean).join("\n")}
                    >
                      <span className="code-process-menu__title"><strong>{tool}</strong>{folder && <span>{folder}</span>}</span>
                      <span className={`code-process-menu__metric${item.cpu >= HEAVY_CPU_PERCENT ? " is-heavy" : ""}`} aria-label={`${formatPercent(item.cpu)} CPU`}>{formatPercent(item.cpu)}</span>
                      <span className="code-process-menu__metric" aria-label={`${formatBytes(item.memoryBytes)} memory`}>{formatBytes(item.memoryBytes)}</span>
                      {item.internal ? (
                        <span className="code-process-menu__action-slot" aria-hidden="true" />
                      ) : isQuitting ? (
                        <span className="code-process-menu__action-slot code-process-menu__status">Quitting</span>
                      ) : needsForce ? (
                        <button type="button" className="code-process-menu__force" onClick={() => quit([item], { force: true })}>Force quit</button>
                      ) : (
                        <button
                          type="button"
                          className="code-process-menu__quit"
                          aria-label={`Quit ${item.name}`}
                          title="Quit (⌥-click to force)"
                          onClick={(event) => quit([item], { force: event.altKey })}
                        ><X size={12} weight="bold" /></button>
                      )}
                    </div>
                  );
                })}
              </section>
            );
          })}
          {!snapshot && !error && <p className="code-process-menu__empty">Reading processes…</p>}
          {error && <p className="code-process-menu__empty is-error" role="alert">{error}</p>}
        </div>}
        {outpost.label && <p className="code-process-menu__footer" title={outpost.title}>{outpost.label}</p>}
        </>}
      </PopupSurface>
    )}</MotionPresence>
  );

  const summary = processSummaryLabel(snapshot);
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`sidebar-foot__item sidebar-foot__processes${open ? " is-active" : ""}`}
        data-state={processState}
        onClick={() => { holdOpen(); setOpen((current) => !current); }}
        onPointerEnter={hoverOpen}
        onPointerLeave={hoverClose}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={summary}
      >
        <Cpu size={18} weight={open ? "fill" : "regular"} aria-hidden="true" />
        {hasProcesses && (
          <span key={wakeCount} className="sidebar-foot__process-signal" aria-hidden="true">
            <span className="sidebar-foot__process-dot" />
            <span className="sidebar-foot__process-ring" />
          </span>
        )}
      </button>
      {createPortal(panel, document.body)}
    </>
  );
}
