import { useId, useState } from "react";
import { Check } from "@phosphor-icons/react";
import { menuPickRows } from "./menuPickRows";

/**
 * The searchable body of a menu that picks one row from a list that can grow.
 * The list scrolls inside a fixed height and `pinned` items stay below it.
 * PopupMenu and ContextMenu submenus render it when given a `searchLabel`; the
 * parent owns the surface, focus, Escape and closing.
 */
export function MenuPickList({ items, searchLabel, onPick }) {
  const [query, setQuery] = useState("");
  // Nothing is highlighted until someone points, types or uses the arrows.
  const [activeId, setActiveId] = useState(null);
  const listId = useId();
  const { options, actions } = menuPickRows(items, query);
  const rows = [...options, ...actions];
  const optionId = (id) => `${listId}-${id}`;

  function onKeyDown(event) {
    // The caret needs the left arrow while there is text; otherwise it closes a submenu.
    if (event.key === "ArrowLeft" && query) event.stopPropagation();
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      const active = rows.find((row) => row.id === activeId);
      if (active) onPick(active, query.trim());
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    event.stopPropagation();
    if (!rows.length) return;
    const current = rows.findIndex((row) => row.id === activeId);
    const next = event.key === "ArrowDown"
      ? (current + 1) % rows.length
      : (Math.max(current, 0) - 1 + rows.length) % rows.length;
    setActiveId(rows[next].id);
    document.getElementById(optionId(rows[next].id))?.scrollIntoView({ block: "nearest" });
  }

  function renderRow(item) {
    const { id, label, icon: Icon, checked } = item;
    return (
      <div
        key={id}
        id={optionId(id)}
        className={`menu-pick__row${id === activeId ? " is-active" : ""}${checked ? " is-checked" : ""}`}
        role="option"
        aria-selected={Boolean(checked)}
        onPointerMove={() => setActiveId(id)}
        onClick={() => onPick(item, query.trim())}
      >
        {Icon ? <Icon size={14} aria-hidden="true" /> : null}
        <span title={label}>{label}</span>
        {checked ? <Check size={14} aria-hidden="true" /> : null}
      </div>
    );
  }

  return (
    <div className="menu-pick">
      <input
        className="menu-pick__search"
        value={query}
        onChange={(event) => {
          const next = event.target.value;
          const found = menuPickRows(items, next);
          setQuery(next);
          setActiveId(next.trim() ? (found.options[0] || found.actions[0])?.id ?? null : null);
        }}
        onKeyDown={onKeyDown}
        placeholder={searchLabel}
        role="combobox"
        aria-label={searchLabel}
        aria-expanded="true"
        aria-controls={listId}
        aria-activedescendant={activeId ? optionId(activeId) : undefined}
        autoComplete="off"
        spellCheck={false}
      />
      <div id={listId} role="listbox" aria-label={searchLabel}>
        {options.length ? <div className="menu-pick__list">{options.map(renderRow)}</div> : null}
        {!options.length && query.trim() ? <p className="menu-pick__empty">No matches</p> : null}
        {actions.length ? <div className="menu-pick__actions">{actions.map(renderRow)}</div> : null}
      </div>
    </div>
  );
}
