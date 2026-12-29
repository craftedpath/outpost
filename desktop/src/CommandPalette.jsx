import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChatDots, ClockCounterClockwise, Hash, MagnifyingGlass } from "@phosphor-icons/react";
import { MotionBackdrop, MotionPresence } from "./Motion";
import { PopupSurface } from "./PopupSurface";
import { describeSchedule } from "./routineSchedule";

function matchesQuery(haystack, query) {
  return !query || String(haystack || "").toLowerCase().includes(query);
}

function routineDetail(entry) {
  const schedule = describeSchedule(entry.routine.schedule, entry.routine.cron);
  return entry.routine.enabled ? schedule : "Paused";
}

export function CommandPalette(props) {
  return <MotionPresence exitToken="--modal-close-dur">{props.open && <CommandPaletteContent {...props} />}</MotionPresence>;
}

function CommandPaletteContent({
  open = false,
  pages = [],
  projects = [],
  databases = [],
  routines = [],
  onClose = () => {},
  onOpenAgent = () => {},
  onOpenProject = () => {},
  onOpenDatabase = () => {},
  onOpenRoutine = () => {},
}) {
  const inputRef = useRef(null);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const normalized = query.trim().toLowerCase();

  const routineItems = useMemo(
    () => routines.filter((entry) => matchesQuery(`${entry.routine.name} ${describeSchedule(entry.routine.schedule, entry.routine.cron)}`, normalized)),
    [normalized, routines],
  );
  const projectItems = useMemo(
    () => projects.filter((project) => !normalized || matchesQuery(`${project.name} ${project.status || ""} ${project.health || ""}`, normalized)),
    [normalized, projects],
  );
  const databaseItems = useMemo(
    () => databases.filter((database) => !normalized || matchesQuery(`${database.pluralName || ""} ${database.name || ""} ${database.description || ""}`, normalized)),
    [databases, normalized],
  );
  const items = useMemo(() => [
    { id: "agent", kind: "agent", label: "Agent", detail: "Open chat" },
    ...pages.map((page) => ({ id: `page:${page.id}`, kind: "page", label: page.label, detail: `Open ${page.label}`, page })),
    ...projectItems.map((project) => ({ id: `project:${project.providerId}:${project.id}`, kind: "project", label: project.name, detail: `${project.status || "Active"} · ${project.health || "healthy"}`, project })),
    ...databaseItems.map((database) => ({
      id: `database:${database.providerId}:${database.slug || database.id}`,
      kind: "database",
      label: database.pluralName || database.name,
      detail: database.description || database.name,
      database,
    })),
    ...routineItems.map((entry) => ({
      id: `routine:${entry.botId}:${entry.routine.id}`,
      kind: "routine",
      label: entry.routine.name.trim() || "New routine",
      detail: routineDetail(entry),
      entry,
    })),
  ].filter((item) => item.kind === "page" || item.kind === "agent" ? !normalized || matchesQuery(`${item.label} ${item.detail}`, normalized) : true), [databaseItems, pages, projectItems, routineItems, normalized]);

  const groups = [
    { id: "actions", label: "Actions", items: items.filter((item) => item.kind === "page" || item.kind === "agent") },
    { id: "projects", label: "Projects", items: items.filter((item) => item.kind === "project") },
    { id: "databases", label: "Databases", items: items.filter((item) => item.kind === "database") },
    { id: "routines", label: "Schedules", items: items.filter((item) => item.kind === "routine") },
  ].filter((group) => group.items.length);

  function close() {
    onClose();
  }

  function run(item = items[activeIndex]) {
    if (!item) return;
    if (item.kind === "agent") onOpenAgent();
    else if (item.kind === "project") onOpenProject(item.project);
    else if (item.kind === "page") item.page.onSelect();
    else if (item.kind === "database") onOpenDatabase(item.database);
    else if (item.kind === "routine") onOpenRoutine(item.entry.botId, item.entry.routine.id);
    close();
  }

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIndex(0);
    window.requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  useEffect(() => {
    setActiveIndex((current) => Math.min(current, Math.max(items.length - 1, 0)));
  }, [items.length]);

  if (!open) return null;

  return createPortal(
    <MotionBackdrop className="command-palette-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
      <PopupSurface variant="modal" className="command-palette" role="dialog" aria-label="Search" groupId="command-palette" onRequestClose={close}>
        <label className="command-palette__search">
          <MagnifyingGlass size={16} />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => { setQuery(event.target.value); setActiveIndex(0); }}
            placeholder="Search pages, projects, databases, and schedules"
            aria-label="Search pages, projects, databases, and schedules"
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                close();
              } else if (event.key === "ArrowDown" && items.length) {
                event.preventDefault();
                setActiveIndex((current) => (current + 1) % items.length);
              } else if (event.key === "ArrowUp" && items.length) {
                event.preventDefault();
                setActiveIndex((current) => (current - 1 + items.length) % items.length);
              } else if (event.key === "Enter") {
                event.preventDefault();
                run();
              }
            }}
          />
        </label>
        <div className="command-palette__results" role="listbox" aria-label="Search results">
          {groups.map((group) => (
            <section className="command-palette__section" key={group.id}>
              <strong className="command-palette__heading">{group.label}</strong>
              {group.items.map((item) => {
                const index = items.indexOf(item);
                return (
                  <button
                    type="button"
                    key={item.id}
                    className={index === activeIndex ? "is-active" : ""}
                    role="option"
                    aria-selected={index === activeIndex}
                    onPointerEnter={() => setActiveIndex(index)}
                    onClick={() => run(item)}
                  >
                    {item.kind === "agent" ? (
                      <span className="command-palette__icon" aria-hidden="true"><ChatDots size={16} /></span>
                    ) : item.kind === "page" ? (
                      <span className="command-palette__icon" aria-hidden="true"><item.page.Icon size={16} /></span>
                    ) : item.kind === "project" ? (
                      <span className="project-mark project-mark--palette" aria-hidden="true">#</span>
                    ) : item.kind === "database" ? (
                      <span className="command-palette__icon" aria-hidden="true"><Hash size={16} /></span>
                    ) : (
                      <span className="command-palette__icon is-routine" aria-hidden="true"><ClockCounterClockwise size={16} /></span>
                    )}
                    <span>
                      <strong>{item.label}</strong>
                      <small>{item.detail}</small>
                    </span>
                  </button>
                );
              })}
            </section>
          ))}
          {!items.length && <div className="command-palette__empty">No matching pages, projects, databases, or schedules</div>}
        </div>
      </PopupSurface>
    </MotionBackdrop>,
    document.body,
  );
}
