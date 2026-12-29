import { PageBlank } from "./PageBlank.jsx";
import { useState } from "react";
import { AppHeader } from "./AppHeader";
import { ArrowLeft, CaretDown, ClockCounterClockwise, PencilSimple, Plus, Trash } from "@phosphor-icons/react";
import { Button } from "./Button";
import { describeRoutineTiming, describeSchedule, formatNextRun, linkedCodebases, nextRoutineRun, normalizeRoutineCategory, routineOwnerKind, routineOwnerLabel, routineOwnerOptions, routineOwnerValue, routineProject } from "./routineSchedule";
import { RoutineEditor } from "./RoutineEditor";

/** Ready-made schedules the starters empty state offers. Each fills a new schedule's name, instruction, and timing. */
export const SCHEDULE_STARTERS = [
  { id: "morning-brief", name: "Morning brief", prompt: "Summarize what is due today across my Projects and anything that changed overnight.", schedule: { kind: "weekdays", time: "08:30" } },
  { id: "weekly-report", name: "Weekly report", prompt: "Write a short report of what got done this week and what is still open.", schedule: { kind: "weekly", weekday: 5, time: "16:00" } },
  { id: "inbox-check", name: "Inbox check", prompt: "Check for new requests that need a reply and list them with a suggested next step.", schedule: { kind: "interval", intervalValue: 2, intervalUnit: "hours" } },
];

/** Default list and empty-state designs. Compare the others at /__qa/schedules. */
export const DEFAULT_SCHEDULE_LIST_STYLE = "next";
export const DEFAULT_SCHEDULE_EMPTY_STYLE = "action";

function scheduleWhen(routine) {
  if (routine.completedAt) return "Completed";
  return routine.enabled ? describeRoutineTiming(routine) : "Paused";
}

function scheduleNextRun(routine, now) {
  if (!routine.enabled || !routine.prompt?.trim() || routine.trigger) return "";
  return formatNextRun(nextRoutineRun(routine, now));
}

/** The editor's Belongs to, Runs in, and Commit and push controls for one schedule. */
export function scheduleOwnership({ bot, routine, projects = [], codebases = [], onChangeOwner }) {
  if (!onChangeOwner) return null;
  const inCodebase = routineOwnerKind(bot) === "codebase";
  const project = routineProject(bot, routine);
  const linked = project ? linkedCodebases(codebases, project) : [];
  return {
    value: routineOwnerValue(bot, routine),
    options: routineOwnerOptions({ owner: bot, routine, projects, codebases }),
    onChange: (value, options = {}) => onChangeOwner(bot.id, routine.id, value, options),
    runIn: linked.length ? {
      value: inCodebase ? bot.id : "work",
      options: [{ value: "work", label: "Agent", kind: "work" }, ...linked.map((codebase) => ({ value: codebase.id, label: codebase.name, kind: "code" }))],
    } : null,
    inCodebase,
  };
}

function ScheduleRowActions({ name, onEdit, onDelete }) {
  return (
    <span className="routines-page__routine-actions">
      <button type="button" aria-label={`Edit ${name}`} onClick={onEdit}>
        <PencilSimple size={16} />
      </button>
      <button type="button" aria-label={`Delete ${name}`} onClick={onDelete}>
        <Trash size={16} />
      </button>
    </span>
  );
}

/**
 * Category designs from /__qa/schedule-categories. The app uses `headings`
 * (Quiet headings); `none` is the flat list. Grouping waits until at least one
 * schedule has a category, so nobody sees a lone Uncategorized heading.
 */
export const SCHEDULE_CATEGORY_STYLES = ["none", "headings", "groups", "tabs"];
export const DEFAULT_SCHEDULE_CATEGORY_STYLE = "headings";
export const UNCATEGORIZED = "Uncategorized";

export function routineCategory(routine) {
  return normalizeRoutineCategory(routine?.category);
}

/** Schedules split by category, A to Z, then Uncategorized when any lack one. */
export function scheduleCategoryGroups(items) {
  const byName = new Map();
  for (const item of items) {
    const name = routineCategory(item.routine) || UNCATEGORIZED;
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(item);
  }
  return [...byName.entries()]
    .map(([name, groupItems]) => ({ name, items: groupItems }))
    .sort((a, b) => (a.name === UNCATEGORIZED) - (b.name === UNCATEGORIZED) || a.name.localeCompare(b.name));
}

/** The named categories in use, with how many schedules each holds, for the editor's picker. */
export function scheduleCategoryOptions(items) {
  return scheduleCategoryGroups(items)
    .filter((group) => group.name !== UNCATEGORIZED)
    .map((group) => ({ name: group.name, count: group.items.length }));
}

function ScheduleRow({ bot, routine, listStyle, now, onOpenRoutine, onDeleteRoutine }) {
  const name = routine.name.trim() || "New routine";
  const open = () => onOpenRoutine(bot.id, routine.id);
  return (
    <div className={`routines-page__routine${routine.enabled ? "" : " is-paused"}`}>
      <button type="button" className="routines-page__routine-open" onClick={open}>
        {listStyle === "stacked" && <ClockCounterClockwise size={16} className="routines-page__routine-icon" aria-hidden="true" />}
        <span className="routines-page__routine-name">{name}</span>
        {listStyle === "next" && <span className="routines-page__routine-owner">{routineOwnerLabel(bot, routine)}</span>}
        <span className="routines-page__routine-when">{scheduleWhen(routine)}</span>
        {listStyle === "next" && <span className="routines-page__routine-next">{scheduleNextRun(routine, now) || "None"}</span>}
        {listStyle === "stacked" && routine.prompt?.trim() && <span className="routines-page__routine-prompt">{routine.prompt}</span>}
      </button>
      <ScheduleRowActions name={name} onEdit={open} onDelete={() => onDeleteRoutine(bot.id, routine.id)} />
    </div>
  );
}

/**
 * A category's heading. `headings` is a quiet label; `groups` is a button
 * that folds the category away and keeps its count visible.
 */
function CategoryHeading({ style, name, count, collapsed, onToggle }) {
  if (style === "headings") {
    return <h3 className="routines-page__category is-label"><span>{name}</span></h3>;
  }
  return (
    <h3 className="routines-page__category is-toggle">
      <button type="button" aria-expanded={!collapsed} onClick={onToggle}>
        <CaretDown size={12} weight="bold" aria-hidden="true" />
        <span>{name}</span>
        <small>{count}</small>
      </button>
    </h3>
  );
}

function CategoryTabs({ groups, total, selected, onSelect }) {
  const tabs = [{ name: "All", count: total }, ...groups.map((group) => ({ name: group.name, count: group.items.length }))];
  return (
    <div className="routines-page__tabs" role="tablist" aria-label="Categories">
      {tabs.map((tab) => (
        <button key={tab.name} type="button" role="tab" aria-selected={tab.name === selected} onClick={() => onSelect(tab.name)}>
          <span>{tab.name}</span>
          <small>{tab.count}</small>
        </button>
      ))}
    </div>
  );
}

function ScheduleEmpty({ style, onAddRoutine }) {
  if (style === "line") {
    return <p className="routines-page__empty">No schedules yet. Add one here or ask Outpost to create one.</p>;
  }
  return (
    <PageBlank icon={ClockCounterClockwise} title="No schedules yet" detail="Schedules run Outpost on a timer, like a morning brief on weekdays or a report every Friday." className={`routines-page__blank is-${style}`}>
      {style === "action" && onAddRoutine && (
        <Button onClick={() => onAddRoutine()}><Plus size={14} />New schedule</Button>
      )}
      {style === "starters" && onAddRoutine && (
        <ul className="routines-page__starters" aria-label="Start from">
          {SCHEDULE_STARTERS.map((starter) => (
            <li key={starter.id}>
              <button type="button" onClick={() => onAddRoutine(starter)}>
                <span>{starter.name}</span>
                <small>{describeSchedule(starter.schedule)}</small>
                <Plus size={14} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </PageBlank>
  );
}

/**
 * Schedules is the page for every scheduled routine. It lists them, adds new
 * ones, and edits one in place, so schedules never open inside the agent chat.
 */
export function RoutinesPage({
  resolveDataRun,
  trackingAvailable,
  groups = [],
  editing = null,
  sidebarToggle = null,
  listStyle = DEFAULT_SCHEDULE_LIST_STYLE,
  emptyStyle = DEFAULT_SCHEDULE_EMPTY_STYLE,
  now = new Date(),
  onAddRoutine,
  notice = "",
  startsByTimer = true,
  onOpenRoutine,
  onCloseRoutine,
  onChangeRoutine,
  onChangeRoutineOwner,
  projects = [],
  codebases = [],
  onDeleteRoutine,
  onTestRunRoutine,
  categoryStyle: requestedCategoryStyle = DEFAULT_SCHEDULE_CATEGORY_STYLE,
}) {
  const [collapsed, setCollapsed] = useState([]);
  const [selectedTab, setSelectedTab] = useState("All");
  const items = groups.flatMap(({ bot, routines }) => (routines || []).map((routine) => ({ bot, routine })));
  const categoryStyle = items.some(({ routine }) => routineCategory(routine)) ? requestedCategoryStyle : "none";
  const categoryGroups = categoryStyle === "none" ? [] : scheduleCategoryGroups(items);
  const grouped = categoryStyle === "headings" || categoryStyle === "groups";
  const visibleItems = categoryStyle === "tabs" && selectedTab !== "All"
    ? (categoryGroups.find((group) => group.name === selectedTab)?.items || [])
    : items;

  if (editing) {
    const { bot, routine } = editing;
    return (
      <>
        <AppHeader className="workspace-header">
          {sidebarToggle}
          <div className="workspace-header__identity">
            <button type="button" className="icon-button" onClick={onCloseRoutine} aria-label="Back to schedules"><ArrowLeft size={16} /></button>
            <strong>{routine.name.trim() && routine.name !== "New routine" ? routine.name : "New schedule"}</strong>
          </div>
        </AppHeader>
        <section className="routines-page routines-page--editor" aria-label="Schedule">
          <RoutineEditor
            resolveDataRun={resolveDataRun}
            trackingAvailable={trackingAvailable}
            owner={bot}
            routine={routine}
            ownership={scheduleOwnership({ bot, routine, projects, codebases, onChangeOwner: onChangeRoutineOwner })}
            category={{ categories: scheduleCategoryOptions(items) }}
            now={now}
            onChange={(changes) => onChangeRoutine(bot.id, routine.id, changes)}
            onDelete={() => onDeleteRoutine(bot.id, routine.id)}
            onTestRun={() => onTestRunRoutine(bot.id, routine)}
          />
        </section>
      </>
    );
  }

  return (
    <>
      <AppHeader className="workspace-header">
        {sidebarToggle}
        <div className="workspace-header__identity">
          <ClockCounterClockwise size={16} />
          <strong>Schedules</strong>
        </div>
        {onAddRoutine && (
          <div className="workspace-header__actions">
            <button type="button" className="icon-button" onClick={() => onAddRoutine()} aria-label="New schedule" title="New schedule"><Plus size={16} /></button>
          </div>
        )}
      </AppHeader>
      <section className={`routines-page${!items.length && emptyStyle !== "line" ? " is-blank" : ""}`} aria-label="Schedules">
        {notice ? <p className="routines-page__notice" role="status">{notice}</p> : null}
        {startsByTimer ? null : <p className="routines-page__notice">This is a development build, so schedules don't start by themselves here. Open one and choose Test run to run it.</p>}
        {!items.length && <ScheduleEmpty style={emptyStyle} onAddRoutine={onAddRoutine} />}
        {items.length > 0 && categoryStyle === "tabs" && (
          <CategoryTabs groups={categoryGroups} total={items.length} selected={selectedTab} onSelect={setSelectedTab} />
        )}
        {items.length > 0 && (
          <div className={`routines-page__table is-${listStyle}${categoryStyle !== "none" ? ` has-categories is-${categoryStyle}` : ""}`}>
            {listStyle === "next" && (
              <div className="routines-page__columns" aria-hidden="true">
                <span>Schedule</span><span>Belongs to</span><span>Runs</span><span>Next run</span><span />
              </div>
            )}
            {!grouped && visibleItems.map(({ bot, routine }) => (
              <ScheduleRow key={`${bot.id}:${routine.id}`} bot={bot} routine={routine} listStyle={listStyle} now={now} onOpenRoutine={onOpenRoutine} onDeleteRoutine={onDeleteRoutine} />
            ))}
            {grouped && categoryGroups.map((group) => (
              <div className="routines-page__category-group" key={group.name}>
                <CategoryHeading
                  style={categoryStyle}
                  name={group.name}
                  count={group.items.length}
                  collapsed={collapsed.includes(group.name)}
                  onToggle={() => setCollapsed((names) => names.includes(group.name) ? names.filter((name) => name !== group.name) : [...names, group.name])}
                />
                {!collapsed.includes(group.name) && group.items.map(({ bot, routine }) => (
                  <ScheduleRow key={`${bot.id}:${routine.id}`} bot={bot} routine={routine} listStyle={listStyle} now={now} onOpenRoutine={onOpenRoutine} onDeleteRoutine={onDeleteRoutine} />
                ))}
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
