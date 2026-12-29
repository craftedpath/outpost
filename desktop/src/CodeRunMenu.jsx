import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BookmarkSimple, Play } from "@phosphor-icons/react";
import { MotionPresence } from "./Motion";
import { PopupSurface } from "./PopupSurface";
import { smartPopupPosition } from "./popupPlacement";
import { runPickerEntries } from "./codeCommands";

const HOVER_CLOSE_DELAY = 180;

/**
 * The Run control. It opens a compact searchable picker of saved commands
 * (always first), recent commands, and package.json and composer.json scripts;
 * typing a new line offers to run it as-is. Enter runs the highlighted row,
 * Cmd+Enter saves it, and each row's trailing bookmark saves or unsaves the
 * command. A running command shows a live dot; running it again stops it and
 * reruns it in its Terminal tab.
 *
 * `variant="details"` is the Run a command row at the top of a folder chat's
 * details card. Like the card's Project menu, resting the pointer on it opens
 * the picker beside the card without taking focus, and leaving both closes it
 * unless the user is typing in the picker. A click opens it and focuses the search.
 */
export function CodeRunMenu({ presets = [], recent = [], packageJson = "", composerJson = "", runningPresetIds = [], onOpen, onRun, onSave, onRemove, variant = "header" }) {
  const [open, setOpen] = useState(false);
  const [openedByHover, setOpenedByHover] = useState(false);
  const hoverCloseTimer = useRef(null);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [position, setPosition] = useState(null);
  const triggerRef = useRef(null);
  const surfaceRef = useRef(null);
  const inputRef = useRef(null);
  const listId = useId();
  const groups = useMemo(() => runPickerEntries(presets, packageJson, runningPresetIds, query, recent, composerJson), [composerJson, packageJson, presets, query, recent, runningPresetIds]);
  const commandCount = useMemo(() => runPickerEntries(presets, packageJson, [], "", recent, composerJson).reduce((sum, group) => sum + group.entries.length, 0), [composerJson, packageJson, presets, recent]);
  const hovers = variant === "details";
  const rows = groups.flatMap((group) => group.entries);
  const active = rows[Math.min(activeIndex, rows.length - 1)] || null;
  const anyRunning = runningPresetIds.length > 0;

  function close({ focusTrigger = false } = {}) {
    clearTimeout(hoverCloseTimer.current);
    setOpen(false);
    setOpenedByHover(false);
    if (focusTrigger) triggerRef.current?.focus();
  }

  function show({ byHover = false } = {}) {
    setQuery("");
    setActiveIndex(0);
    setOpenedByHover(byHover);
    onOpen?.();
    setOpen(true);
  }

  function toggle() {
    // A click on a hover-opened picker keeps it open and moves focus to its search.
    if (open && openedByHover) {
      setOpenedByHover(false);
      inputRef.current?.focus();
      return;
    }
    if (open) {
      close();
      return;
    }
    show();
  }

  function hoverEnter() {
    clearTimeout(hoverCloseTimer.current);
    if (!open) show({ byHover: true });
  }

  function hoverLeave() {
    clearTimeout(hoverCloseTimer.current);
    hoverCloseTimer.current = setTimeout(() => {
      // Someone typing in the picker keeps it open until Escape or a click elsewhere.
      if (surfaceRef.current?.contains(document.activeElement)) return;
      close();
    }, HOVER_CLOSE_DELAY);
  }

  useEffect(() => () => clearTimeout(hoverCloseTimer.current), []);
  const hoverHandlers = hovers ? { onPointerEnter: hoverEnter, onPointerLeave: hoverLeave } : {};

  function run(entry = active) {
    if (!entry) return;
    onRun?.(entry);
    close();
  }

  function save(entry = active) {
    if (!entry || entry.source === "saved") return;
    onSave?.(entry);
    setQuery("");
    setActiveIndex(0);
  }

  useEffect(() => {
    if (!open) return undefined;
    if (!openedByHover) window.requestAnimationFrame(() => inputRef.current?.focus());
    function closeOutside(event) {
      if (!triggerRef.current?.contains(event.target) && !surfaceRef.current?.contains(event.target)) close();
    }
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open, openedByHover]);

  useLayoutEffect(() => {
    if (!open) return undefined;
    function place() {
      const rect = triggerRef.current?.getBoundingClientRect();
      const surface = surfaceRef.current;
      if (!rect || !surface) return;
      setPosition(smartPopupPosition(rect, { width: surface.offsetWidth, height: surface.scrollHeight }, {
        placement: variant === "details" ? "left-start" : "bottom-end",
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        maxHeight: 380,
      }));
    }
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open, rows.length]);

  useEffect(() => {
    setActiveIndex((current) => Math.min(current, Math.max(rows.length - 1, 0)));
  }, [rows.length]);

  useEffect(() => {
    if (!open || !active) return;
    surfaceRef.current?.querySelector(`[data-run-id="${CSS.escape(active.id)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  function onKeyDown(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      close({ focusTrigger: true });
    } else if (event.key === "ArrowDown" && rows.length) {
      event.preventDefault();
      setActiveIndex((current) => (current + 1) % rows.length);
    } else if (event.key === "ArrowUp" && rows.length) {
      event.preventDefault();
      setActiveIndex((current) => (current - 1 + rows.length) % rows.length);
    } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      save();
    } else if (event.key === "Enter") {
      event.preventDefault();
      run();
    }
  }

  const picker = (
    <MotionPresence exitToken="--dropdown-close-dur">{open && (
      <PopupSurface
        ref={surfaceRef}
        className="popup-menu__surface is-portaled code-run-menu"
        role="dialog"
        aria-label="Run a command"
        onRequestClose={close}
        style={position || { visibility: "hidden" }}
        {...hoverHandlers}
      >
        <input
          ref={inputRef}
          className="code-run-menu__search"
          value={query}
          onChange={(event) => { setQuery(event.target.value); setActiveIndex(0); }}
          onKeyDown={onKeyDown}
          placeholder="Run or search · ⌘↵ saves"
          aria-label="Run a command or search scripts"
          aria-controls={listId}
          aria-activedescendant={active ? `${listId}-${active.id}` : undefined}
          autoComplete="off"
          spellCheck={false}
        />
        <div className="code-run-menu__list" id={listId} role="listbox" aria-label="Commands">
          {groups.map((group) => (
            <section key={group.id} className="code-run-menu__group" aria-label={group.label || undefined}>
              {group.label && <strong className="code-run-menu__heading">{group.label}</strong>}
              {group.entries.map((entry) => {
                const index = rows.indexOf(entry);
                const isActive = entry === active;
                return (
                  <div
                    key={entry.id}
                    id={`${listId}-${entry.id}`}
                    data-run-id={entry.id}
                    className={`code-run-menu__row${isActive ? " is-active" : ""}`}
                    role="option"
                    aria-selected={isActive}
                    onPointerEnter={() => setActiveIndex(index)}
                    onClick={() => run(entry)}
                  >
                    <code title={entry.command}>{entry.command}</code>
                    {entry.running && <span className="code-pane-menu__live" aria-label="Running" title="Running · runs again in its terminal" />}
                    {entry.source === "saved" ? (
                      <button
                        type="button"
                        tabIndex={-1}
                        className="code-run-menu__action"
                        aria-label={`Unsave ${entry.command}`}
                        title="Unsave"
                        onClick={(event) => { event.stopPropagation(); onRemove?.(entry); }}
                      ><BookmarkSimple size={12} weight="fill" /></button>
                    ) : (
                      <button
                        type="button"
                        tabIndex={-1}
                        className="code-run-menu__action"
                        aria-label={`Save ${entry.command}`}
                        title="Save (⌘↵)"
                        onClick={(event) => { event.stopPropagation(); save(entry); }}
                      ><BookmarkSimple size={12} /></button>
                    )}
                  </div>
                );
              })}
            </section>
          ))}
          {!rows.length && (
            <p className="code-run-menu__empty">Type a command, like <code>npm run dev</code>, and press ↵ to run it.</p>
          )}
        </div>
      </PopupSurface>
    )}</MotionPresence>
  );

  return (
    <>
      {variant === "details" ? (
        <button
          ref={triggerRef}
          type="button"
          className={`chat-details__row code-run-menu__trigger${open ? " is-open" : ""}`}
          onClick={toggle}
          {...hoverHandlers}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={anyRunning ? "Run a command, one is running" : "Run a command"}
        >
          <Play size={16} aria-hidden="true" />
          <span>Run a command</span>
          {anyRunning ? <span className="code-pane-menu__live" aria-hidden="true" /> : <span className="chat-details__count">{commandCount}</span>}
        </button>
      ) : (
        <button
          ref={triggerRef}
          type="button"
          className={`icon-button workspace-header__run${open ? " is-active" : ""}${anyRunning ? " is-live" : ""}`}
          onClick={toggle}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={anyRunning ? "Run a command (one is running)" : "Run a command"}
          title="Run a command"
        >
          <Play size={16} weight="bold" aria-hidden="true" />
        </button>
      )}
      {createPortal(picker, document.body)}
    </>
  );
}
