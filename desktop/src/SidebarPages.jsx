import { useRef, useState } from "react";
import { CirclesFour, SlidersHorizontal } from "@phosphor-icons/react";
import { PopupMenu } from "./PopupMenu";
import { SidebarCustomize } from "./SidebarCustomize";

/**
 * The first rows of the sidebar, above the folder picker: the pages checked in
 * `layout`, then More, whose menu opens beside the sidebar with the unchecked
 * pages and Customize sidebar. `due` counts Today's due work.
 */
export function SidebarPages({ pages, layout, onLayoutChange, due = 0, waiting = 0 }) {
  const [customizing, setCustomizing] = useState(false);
  const navRef = useRef(null);
  const dueLabel = due > 0 ? `${due > 99 ? "99+" : due} due` : "";

  if (customizing) {
    return (
      <SidebarCustomize
        pages={pages}
        layout={layout}
        onChange={onLayoutChange}
        onDone={() => {
          setCustomizing(false);
          requestAnimationFrame(() => navRef.current?.querySelector(".popup-menu > button")?.focus());
        }}
      />
    );
  }

  const pick = (shown) => layout.filter((entry) => entry.shown === shown).map(({ id }) => pages.find((page) => page.id === id)).filter(Boolean);
  const rows = pick(true);
  const more = pick(false);
  const moreActive = more.some((page) => page.active);
  return (
    <nav className="sidebar-pages" aria-label="Pages" ref={navRef}>
      {rows.map(({ id, label, Icon, onSelect, active }) => (
        <button
          key={id}
          type="button"
          className={`sidebar-pages__item${active ? " is-active" : ""}`}
          onClick={onSelect}
          aria-current={active ? "page" : undefined}
        >
          <Icon size={16} weight={active ? "fill" : "regular"} aria-hidden="true" />
          <span>{label}</span>
          {id === "log" && waiting > 0 ? <span className="sidebar-pages__due">{waiting}</span> : null}
          {id === "today" && dueLabel ? <span className="sidebar-pages__due">{dueLabel}</span> : null}
        </button>
      ))}
      <PopupMenu
        label="More pages"
        portal
        placement="left-start"
        openOnHover
        surfaceClassName="sidebar-more"
        items={[
          ...more.map(({ id, label, Icon, onSelect }) => ({ id, label, icon: Icon, onSelect, hint: id === "today" ? dueLabel : id === "log" && waiting ? String(waiting) : "" })),
          { id: "customize", label: "Customize sidebar", icon: SlidersHorizontal, separatorBefore: more.length > 0, onSelect: () => setCustomizing(true) },
        ]}
        trigger={(props, open) => (
          <button {...props} type="button" className={`sidebar-pages__item${moreActive ? " is-active" : ""}${open ? " is-open" : ""}`}>
            <CirclesFour size={16} weight={moreActive ? "fill" : "regular"} aria-hidden="true" />
            <span>More</span>
          </button>
        )}
      />
    </nav>
  );
}
