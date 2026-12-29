import "./browserTabGroups.css";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { DotsThree, PencilSimple, Rows, CheckSquare, FolderOpen, GitDiff, Globe, HandPalm, Plus, SpeakerHigh, SpeakerSlash, SquaresFour, Stack, TerminalWindow, X } from "@phosphor-icons/react";
import { AgentCursorIcon } from "./agentCursorDesigns.jsx";
import { browserGroupName, browserTabSections, visibleBrowserGroups } from "./browserTabGroups";
import { TabStripMotion } from "./TabStripMotion";
import { PopupMenu } from "./PopupMenu";
import { codePaneTabDropIndex, codePaneTabsAreCompact, codePaneTabKind, codePaneTabLabel, moveCodePaneTab, normalizeCodePaneTabs } from "./codePane";
import { spaceIconComponent } from "./spaceAppearance.jsx";

const TAB_META = {
  browser: { label: "Browser", Icon: Globe },
  terminal: { label: "Terminal", Icon: TerminalWindow },
  files: { label: "Files", Icon: FolderOpen },
  changes: { label: "Changes", Icon: GitDiff },
  canvas: { label: "Canvases", Icon: Stack },
  launcher: { label: "New tab", Icon: SquaresFour },
  space: { label: "Database", Icon: CheckSquare },
};
const DRAG_THRESHOLD = 4;
const EDGE_SCROLL_ZONE = 28;
const EDGE_SCROLL_STEP = 8;

/** A page's favicon, falling back to the globe when it fails to load. */
function TabFavicon({ src }) {
  const [failed, setFailed] = useState("");
  if (!src || failed === src) return <Globe size={14} />;
  return <img className="code-pane-tab__favicon" src={src} alt="" width={14} height={14} draggable={false} onError={() => setFailed(src)} />;
}

/** DOM-safe suffix shared by a tab and the panel it controls. */
export function codePaneTabDomId(tab) {
  return String(tab || "").replace(/[^a-zA-Z0-9_-]/g, "-");
}

/**
 * Tabs sit in the order they were opened and can be dragged into a new order.
 * They crowd the way browser tabs do: first every tab shrinks and its label
 * truncates, then (compact) inactive tabs fall back to their icon while the
 * active one keeps its label and close X, and only past that does the strip
 * scroll, fading at whichever edge has more. The + sits outside the scrolling
 * list, so it never covers or clips a tab.
 * The + drops a menu of every tool (`addItems`), each opening as a tab. A
 * space tab shows one Project database, with that database's icon.
 * `agentTabs` lists tabs a run is using: their icon becomes the agent cursor
 * with a superscript accent dot, which survives compact mode, and their
 * accessible label says so. `agentRunClasses` maps those tabs to their run's
 * color class, so the dot matches that run's cursor and pill. `agentStates`
 * says what the run is doing in each: "acting" (pointer with a moving dot and a
 * ring sweeping the tab), "held" (faint pointer, the run works in another tab)
 * or "waiting" (a raised hand while the chat waits on the person).
 * `pages` holds each browser tab's page title, favicon and sound. A tab
 * playing sound, or muted, shows a speaker that toggles `onToggleMute`.
 */
export function CodePaneTabs({ groups, onGroup, ...props }) {
  const visibleGroups = visibleBrowserGroups(groups);
  const order = JSON.stringify([props.active, props.tabs, visibleGroups.map(({ id, collapsed, tabs }) => [id, collapsed, tabs])]);
  return (
    <TabStripMotion order={order}>
      {(motionRef, stopMotion) => visibleGroups.length
        ? <GroupedTabs {...props} order={order} groups={visibleGroups} onGroup={onGroup} motionRef={motionRef} stopMotion={stopMotion} />
        : <TabStrip {...props} motionRef={motionRef} stopMotion={stopMotion} />}
    </TabStripMotion>
  );
}

// Both the individual lists and the row containing the groups can scroll.
function useTabFades(ref, order) {
  const [classes, setClasses] = useState("");
  useLayoutEffect(() => {
    const row = ref.current;
    function measure() {
      // Not scrollWidth: it counts a tab mid-slide, and nothing measures again once the slide ends.
      const first = row.firstElementChild;
      const end = row.lastElementChild;
      const width = first ? end.offsetLeft + end.offsetWidth - first.offsetLeft : 0;
      const scrolls = width - row.clientWidth > 1;
      const left = scrolls && row.scrollLeft > 1;
      const right = scrolls && row.scrollLeft + row.clientWidth < width - 1;
      setClasses(`${left ? " has-more-left" : ""}${right ? " has-more-right" : ""}`);
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    // A rename or collapse can change scrollWidth without resizing the row.
    for (const child of row.children) observer.observe(child);
    row.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer.disconnect();
      row.removeEventListener("scroll", measure);
    };
  }, [ref, order]);
  return classes;
}

function GroupedTabs({ motionRef, order, groups, onGroup, addItems, tabs, onReorder, ...props }) {
  const rowRef = useRef(null);
  const fades = useTabFades(rowRef, order);
  const sections = browserTabSections(tabs, groups);
  // Let strips shrink into the existing compact mode before the entire row
  // scrolls. Leave room for 32px icons, 4px gaps and the 96px selected tab.
  const members = (items, key) => (
    <TabStrip key={key} {...props} tabs={items} minWidth={Math.max(64, items.length * 36 - 4 + (items.includes(props.active) ? 64 : 0))} onReorder={onReorder && (order => {
      let index = 0;
      onReorder(tabs.map(tab => items.includes(tab) ? order[index++] : tab));
    })} />
  );
  return (
    <div className="code-pane-tabs" ref={motionRef}>
      <div ref={rowRef} className={`browser-groups${fades}`} onWheel={event => {
        const row = event.currentTarget;
        if (!event.deltaX && !event.ctrlKey && row.scrollWidth > row.clientWidth) row.scrollLeft += event.deltaY;
      }}>
        {sections.map(({ group, tabs: items }, index) => group ? (
          <BrowserGroup key={`group:${group.id}`} group={group} onGroup={onGroup} {...props}>
            {!group.collapsed && members(items)}
          </BrowserGroup>
        ) : members(items, `personal:${index}`))}
      </div>
      {addItems?.length > 0 && <AddTab items={addItems} />}
    </div>
  );
}

function BrowserGroup({ group, onGroup, active, agentStates = {}, agentTabs = [], children }) {
  const [editing, setEditing] = useState(false);
  const selected = group.tabs.includes(active);
  const root = useRef(null);
  useLayoutEffect(() => {
    if (selected && group.collapsed) root.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selected, group.collapsed]);
  const waiting = group.tabs.some(tab => agentStates[tab] === "waiting");
  const working = group.tabs.some(tab => agentTabs.includes(tab));
  const toggle = () => onGroup(group.id, "toggle");
  const tone = ["var(--focus)", "var(--success)", "var(--ink-soft)", "var(--danger-ink)"][group.color] ?? "var(--focus)";
  function rename(value) {
    const name = browserGroupName(value);
    if (name && name !== group.name) onGroup(group.id, "rename", name);
    setEditing(false);
  }
  return (
    <div ref={root} className={`browser-group${group.collapsed ? " is-folded" : ""}${selected ? " has-selection" : ""}`} style={{ "--group-color": tone }}>
      <div className="browser-group__head" data-strip-key={`group:${group.id}`}>
        {editing ? (
          <input autoFocus aria-label="Group name" maxLength={32} defaultValue={group.name} onFocus={e => e.target.select()}
            onBlur={e => rename(e.target.value)} onKeyDown={e => {
              e.stopPropagation();
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") { e.currentTarget.value = group.name; e.currentTarget.blur(); }
            }} />
        ) : (
          <button type="button" className="browser-group__toggle" onClick={toggle} aria-expanded={!group.collapsed}
            title={`${group.collapsed ? "Expand" : "Collapse"} ${group.name}`} aria-label={`${group.name}, ${group.tabs.length} ${group.tabs.length === 1 ? "tab" : "tabs"}${waiting ? ", Outpost needs you here" : working ? ", Outpost is working here" : ""}`}>
            <span className="browser-group__count">{group.tabs.length}</span>
            <span className="browser-group__name">{group.name}</span>
            {group.collapsed && (waiting ? <HandPalm weight="fill" size={14}/> : working && <AgentCursorIcon/>)}
          </button>
        )}
        <PopupMenu label="Tab group" portal placement="bottom-start" surfaceClassName="code-pane-menu__surface"
          items={[
            { id: "rename", label: "Rename group", icon: PencilSimple, onSelect: () => setEditing(true) },
            { id: "ungroup", label: "Ungroup tabs", icon: Rows, onSelect: () => onGroup(group.id, "ungroup") },
            { id: "close", label: "Close group", icon: X, onSelect: () => onGroup(group.id, "close") },
          ]}
          trigger={props => <button {...props} type="button" aria-label={`Manage ${group.name}`}><DotsThree size={16} weight="bold" /></button>}
        />
      </div>
      {children}
    </div>
  );
}

function TabStrip({ motionRef, stopMotion, tabs = [], minWidth, active, urls = {}, paths = {}, terminalRuns = {}, spaces = {}, agentTabs = [], agentStates = {}, agentRunClasses = {}, pages = {}, onSelect, onClose, onToggleMute, addItems = null, onReorder }) {
  const visible = normalizeCodePaneTabs(tabs);
  const localRef = useRef(null);
  const stripRef = motionRef || localRef;
  const listRef = useRef(null);
  const gestureRef = useRef(null);
  const suppressClickRef = useRef(false);
  const [drag, setDrag] = useState(null);
  const [compact, setCompact] = useState(false);
  const fades = useTabFades(listRef, JSON.stringify(visible));
  const hasAdd = Boolean(addItems?.length);

  useLayoutEffect(() => {
    const strip = stripRef.current;
    function measure() {
      setCompact(codePaneTabsAreCompact(visible.length, strip.clientWidth, hasAdd));
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(strip);
    return () => observer.disconnect();
  }, [stripRef, visible.length, hasAdd]);

  // The strip scrolls once tabs outgrow the pane; keep the active one in view.
  useLayoutEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.parentElement?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [active, visible.length, compact]);

  useEffect(() => () => gestureRef.current?.stop(), []);

  function beginDrag(event, tab) {
    if (event.button !== 0 || !onReorder || visible.length < 2) return;
    if (event.target.closest(".code-pane-tab__close, .code-pane-tab__sound")) return;
    stopMotion();
    const nodes = [...listRef.current.querySelectorAll(".code-pane-tab")];
    const rects = nodes.map((node) => node.getBoundingClientRect());
    const from = visible.indexOf(tab);
    if (from === -1 || rects.length !== visible.length) return;
    const gap = rects.length > 1 ? Math.max(0, rects[1].left - rects[0].right) : 0;
    const list = listRef.current;
    const gesture = {
      startX: event.clientX,
      pointerX: event.clientX,
      startScroll: list.scrollLeft,
      min: rects[0].left - rects[from].left,
      max: rects.at(-1).right - rects[from].right,
      index: from,
      moved: false,
      frame: 0,
    };

    // Rects were measured once, so fold later strip scrolling into the travel.
    // The slot follows the pointer; only the drawn tab is held inside the strip.
    function update() {
      const travel = gesture.pointerX - gesture.startX + (list.scrollLeft - gesture.startScroll);
      gesture.index = codePaneTabDropIndex(rects, from, travel);
      setDrag({ tab, from, activeAtStart: active, dx: Math.min(Math.max(travel, gesture.min), gesture.max), index: gesture.index, shift: rects[from].width + gap });
    }
    function autoScroll() {
      const bounds = list.getBoundingClientRect();
      const step = gesture.pointerX < bounds.left + EDGE_SCROLL_ZONE ? -EDGE_SCROLL_STEP
        : gesture.pointerX > bounds.right - EDGE_SCROLL_ZONE ? EDGE_SCROLL_STEP : 0;
      if (step) {
        const before = list.scrollLeft;
        list.scrollLeft += step;
        if (list.scrollLeft !== before) update();
      }
      gesture.frame = requestAnimationFrame(autoScroll);
    }
    function move(moveEvent) {
      gesture.pointerX = moveEvent.clientX;
      if (!gesture.moved) {
        if (Math.abs(moveEvent.clientX - gesture.startX) < DRAG_THRESHOLD) return;
        gesture.moved = true;
        if (tab !== active) onSelect?.(tab);
        gesture.frame = requestAnimationFrame(autoScroll);
      }
      update();
    }
    function finish(commit) {
      gesture.stop();
      setDrag(null);
      if (!gesture.moved) return;
      // The click that ends a drag must not count as a tab press.
      suppressClickRef.current = true;
      setTimeout(() => { suppressClickRef.current = false; }, 0);
      if (commit && gesture.index !== from) onReorder(moveCodePaneTab(visible, tab, gesture.index));
    }
    const drop = () => finish(true);
    const cancel = () => finish(false);
    const cancelOnEscape = (keyEvent) => { if (keyEvent.key === "Escape") finish(false); };
    gesture.stop = () => {
      cancelAnimationFrame(gesture.frame);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", drop);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", cancelOnEscape, true);
      gestureRef.current = null;
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", drop);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", cancelOnEscape, true);
    gestureRef.current = gesture;
  }

  function dragOffset(tab, position) {
    if (!drag) return undefined;
    if (tab === drag.tab) return drag.dx;
    if (position > drag.from && position <= drag.index) return -drag.shift;
    if (position < drag.from && position >= drag.index) return drag.shift;
    return 0;
  }

  return (
    <div className="code-pane-tabs" ref={stripRef} style={{ minWidth }}>
      <div className={`code-pane-tabs__list${drag ? " is-reordering" : ""}${compact ? " is-compact" : ""}${fades}`} role="tablist" aria-label="Code inspector" ref={listRef}>
      {visible.map((tab, position) => {
        const kind = codePaneTabKind(tab);
        const Icon = (kind === "space" && spaceIconComponent(spaces[tab]?.icon)) || TAB_META[kind].Icon;
        const label = codePaneTabLabel(tab, visible, urls, paths, terminalRuns, spaces, pages);
        const page = kind === "browser" ? pages[tab] : null;
        const sound = page && (page.audible || page.muted) ? (page.muted ? "muted" : "playing") : "";
        const agentUsing = agentTabs.includes(tab);
        const agentState = agentUsing ? agentStates[tab] || "acting" : "";
        const title = agentState === "waiting" ? `${label}, Outpost needs you here` : agentState === "held" ? `${label}, Outpost may come back to this tab` : agentUsing ? `${label}, Outpost is working here` : label;
        const isActive = active === tab;
        // Keep compact widths fixed while the pointer is using the original bounds.
        const wide = (drag ? drag.activeAtStart : active) === tab;
        const domId = codePaneTabDomId(tab);
        const offset = dragOffset(tab, position);
        return (
          <div
            key={tab}
            data-strip-key={tab}
            className={`code-pane-tab${wide ? " is-wide" : ""}${isActive ? " is-active" : ""}${drag?.tab === tab ? " is-dragging" : ""}${agentUsing ? ` is-agent-using is-agent-${agentState}` : ""}${agentUsing && agentRunClasses[tab] ? ` ${agentRunClasses[tab]}` : ""}`}
            style={offset ? { transform: `translateX(${offset}px)` } : undefined}
            onPointerDown={(event) => beginDrag(event, tab)}
            onAuxClick={(event) => { if (event.button === 1) { event.preventDefault(); onClose?.(tab); } }}
          >
            <button
              type="button"
              role="tab"
              id={`code-pane-tab-${domId}`}
              aria-selected={isActive}
              aria-controls={`code-pane-${domId}`}
              aria-label={title}
              title={title}
              onClick={() => { if (!suppressClickRef.current) onSelect?.(tab); }}
            >
              <span className="code-pane-tab__icon" aria-hidden="true">
                <span className="code-pane-tab__icon-page">{page?.favicon ? <TabFavicon src={page.favicon} /> : <Icon size={14} />}</span>
                {kind === "browser" && <span className="code-pane-tab__icon-agent">{agentState === "waiting" ? <HandPalm size={14} weight="fill" /> : <AgentCursorIcon size={14} dot={agentState !== "held"} />}</span>}
              </span>
              <span>{label}</span>
            </button>
            {sound ? (
              <button
                type="button"
                className={`code-pane-tab__sound${sound === "muted" ? " is-muted" : ""}`}
                onClick={() => onToggleMute?.(tab)}
                aria-label={sound === "muted" ? `Unmute ${label}` : `Mute ${label}`}
                title={sound === "muted" ? "Unmute tab" : "Mute tab"}
              >
                {sound === "muted" ? <SpeakerSlash size={14} /> : <SpeakerHigh size={14} />}
              </button>
            ) : null}
            <button
              type="button"
              className="code-pane-tab__close"
              onClick={() => onClose?.(tab)}
              aria-label={`Close ${label}`}
            >
              <X size={12} />
            </button>
          </div>
        );
      })}
      </div>
      {hasAdd && (
        <AddTab items={addItems} />
      )}
    </div>
  );
}

function AddTab({ items: addItems }) {
  return (
    <PopupMenu
      label="Open a tool"
      portal
      placement="bottom-start"
      surfaceClassName="code-pane-menu__surface"
      items={addItems}
      trigger={(props) => (
        <button
          {...props}
          type="button"
          data-strip-key="add"
          className="code-pane-tabs__add"
          aria-label="New tab"
          title="New tab"
        >
          <Plus size={14} />
        </button>
      )}
    />
  );
}
