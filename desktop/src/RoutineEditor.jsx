import { RoutineData } from "./RoutineData";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Briefcase, CalendarDots, CaretDown, Check, CircleNotch, ClipboardText, ClockCounterClockwise, Code, Copy, Hash, Play, Plus, SlackLogo, WebhooksLogo, X } from "@phosphor-icons/react";
import { MotionPresence, MotionToggle } from "./Motion";
import { Button } from "./Button";
import { InlineEvent } from "./InlineEvent";
import { Input } from "./Input";
import { smartPopupPosition } from "./popupPlacement";
import { PopupSurface } from "./PopupSurface";
import { SectionHeading } from "./SectionHeading";
import {
  HOURLY_MINUTES,
  INTERVAL_OPTIONS,
  SCHEDULE_KINDS,
  describeRoutineTiming,
  describeSchedule,
  formatNextRun,
  monthDayOptions,
  nextRoutineRun,
  isValidSchedule,
  localScheduleDateTime,
  normalizeRunAt,
  runAtFromLocalDateTime,
  timeOptions,
  weekdayOptions,
} from "./routineSchedule";
import { TRIGGER_VERIFICATIONS, slackTriggerSnapshot, triggerErrorMessage } from "./routineTriggers";
import { routineTriggers } from "./workspaceProviderClient";

/** What can start a routine. A schedule keeps its timing sentence; the others show their trigger settings. */
const START_OPTIONS = [
  { value: "schedule", label: "Schedule", icon: CalendarDots },
  { value: "webhook", label: "Webhook", icon: WebhooksLogo },
  { value: "form", label: "Form", icon: ClipboardText },
  { value: "slack", label: "Slack", icon: SlackLogo },
];

/** Icons that stand in for the Agent, Project, and Folder words in schedule dropdowns. */
const OPTION_KINDS = {
  work: { icon: Briefcase, name: "Agent" },
  project: { icon: Hash, name: "Project" },
  code: { icon: Code, name: "Folder" },
};

/**
 * An option's label, led by its kind's icon when it has one. The kind's word
 * stays for screen readers; Agent's label is already the word, so it is not repeated.
 */
function OptionLabel({ option }) {
  const kind = OPTION_KINDS[option?.kind];
  if (!kind) return <span>{option?.label}</span>;
  const Icon = kind.icon;
  return (
    <span className="routine-select__option">
      <Icon size={14} aria-hidden="true" className="routine-select__kind" />
      {option.label !== kind.name && <span className="sr-only">{kind.name}: </span>}
      <span className="routine-select__name">{option.label}</span>
    </span>
  );
}

/**
 * Shared dropdown wiring for the schedule editor's menus: closes on an outside
 * pointer or Escape, and keeps the portaled menu under its trigger.
 */
function useScheduleMenu({ minWidth = 168 } = {}) {
  const [open, setOpen] = useState(false);
  const [portalPosition, setPortalPosition] = useState(null);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);

  useEffect(() => {
    function close(event) {
      if (!rootRef.current?.contains(event.target) && !menuRef.current?.contains(event.target)) setOpen(false);
    }
    function escape(event) {
      if (event.key !== "Escape") return;
      if (menuRef.current?.contains(document.activeElement)) triggerRef.current?.focus();
      setOpen(false);
    }
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", escape);
    };
  }, []);

  useLayoutEffect(() => {
    if (!open) return undefined;
    function sync() {
      const rect = triggerRef.current?.getBoundingClientRect();
      const menu = menuRef.current;
      if (!rect || !menu) return;
      setPortalPosition(smartPopupPosition(rect, {
        width: Math.max(rect.width, minWidth),
        height: menu.scrollHeight || menu.getBoundingClientRect().height,
      }, {
        placement: "bottom-start",
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        maxHeight: 280,
      }));
    }
    sync();
    window.addEventListener("resize", sync);
    window.addEventListener("scroll", sync, true);
    return () => {
      window.removeEventListener("resize", sync);
      window.removeEventListener("scroll", sync, true);
    };
  }, [open, minWidth]);

  return { open, setOpen, portalPosition, rootRef, triggerRef, menuRef };
}

export function RoutineSelect({ label, value, options, onChange, className = "" }) {
  const { open, setOpen, portalPosition, rootRef, triggerRef, menuRef } = useScheduleMenu();
  const popupGroupId = useId();
  const selected = options.find((option) => String(option.value) === String(value)) || options[0];

  return (
    <div className={`routine-select${open ? " is-open" : ""}${className ? ` ${className}` : ""}`} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="routine-select__trigger"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <OptionLabel option={selected} />
        <CaretDown size={14} weight="bold" />
      </button>
      <MotionPresence exitToken="--dropdown-close-dur">{open && createPortal((
        <PopupSurface
          ref={menuRef}
          className="routine-select__menu"
          role="listbox"
          aria-label={label}
          groupId={popupGroupId}
          onRequestClose={() => setOpen(false)}
          style={portalPosition || { visibility: "hidden" }}
        >
          {options.map((option) => {
            const isSelected = String(option.value) === String(selected?.value);
            return (
              <button
                key={String(option.value)}
                type="button"
                role="option"
                aria-selected={isSelected}
                className={isSelected ? "is-selected" : ""}
                onClick={() => {
                  onChange(option.value);
                  setOpen(false);
                }}
              >
                <OptionLabel option={option} />
                {isSelected && <Check size={14} weight="bold" />}
              </button>
            );
          })}
        </PopupSurface>
      ), document.body)}</MotionPresence>
    </div>
  );
}

/** How many category pills show before the rest fold behind a More pill. */
export const CATEGORY_PILL_LIMIT = 8;

/**
 * Every category in use as a one-click pill, plus New category, which turns
 * into a text field. Clicking the selected pill clears it. Past `limit`
 * categories the rest fold behind a More pill; the selected one always shows.
 */
export function CategoryPills({ value = "", categories = [], onChange, limit = CATEGORY_PILL_LIMIT }) {
  const [adding, setAdding] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState("");
  const current = String(value || "").trim();
  const names = categories.map((category) => category.name);
  const all = current && !names.includes(current) ? [...names, current] : names;
  const folded = !expanded && all.length > limit;
  const shown = folded ? all.slice(0, limit) : all;
  const pills = folded && current && !shown.includes(current) ? [...shown.slice(0, limit - 1), current] : shown;
  const hidden = all.length - pills.length;

  function commit() {
    const name = draft.trim();
    if (name) onChange(name);
    setDraft("");
    setAdding(false);
  }

  return (
    <div className="category-pills" role="group" aria-label="Category">
      {pills.map((name) => (
        <button key={name} type="button" aria-pressed={name === current} onClick={() => onChange(name === current ? "" : name)}>
          {name === current && <Check size={12} weight="bold" aria-hidden="true" />}
          <span>{name}</span>
        </button>
      ))}
      {hidden > 0 && (
        <button type="button" className="category-pills__more" onClick={() => setExpanded(true)}>
          <span>{hidden} more</span>
        </button>
      )}
      {expanded && all.length > limit && (
        <button type="button" className="category-pills__more" onClick={() => setExpanded(false)}>
          <span>Show fewer</span>
        </button>
      )}
      {adding ? (
        <Input
          kind="short"
          className="category-pills__input"
          aria-label="New category"
          placeholder="Category name"
          value={draft}
          autoFocus
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              commit();
            }
            if (event.key === "Escape") {
              setDraft("");
              setAdding(false);
            }
          }}
        />
      ) : (
        <button type="button" className="category-pills__new" onClick={() => setAdding(true)}>
          <Plus size={12} weight="bold" aria-hidden="true" />
          <span>New category</span>
        </button>
      )}
    </div>
  );
}

/**
 * A connecting word and the choice after it, kept on one line so a wrapping
 * sentence never ends a line on "on" or "at".
 */
export function SentencePart({ children }) {
  return <span className="routine-sentence-part">{children}</span>;
}

export function secondaryControls(schedule, onScheduleChange) {
  const kind = schedule.kind;
  if (kind === "once") {
    const [date = "", time = "09:00"] = localScheduleDateTime(schedule.runAt).split("T");
    return (
      <div className="routine-schedule__once">
        <Input type="date" aria-label="Run date" value={date} placeholder="Choose a date" onChange={(event) => onScheduleChange({ runAt: runAtFromLocalDateTime(`${event.target.value}T${time}`) })} />
        <Input type="time" aria-label="Run time" value={time} onChange={(event) => onScheduleChange({ runAt: runAtFromLocalDateTime(`${date}T${event.target.value}`) })} />
      </div>
    );
  }
  if (kind === "hourly") {
    return (
      <SentencePart>
        <span className="routine-schedule__join">at</span>
        <RoutineSelect
          label="Minute"
          value={schedule.minute}
          options={HOURLY_MINUTES.map((minute) => ({ value: minute, label: `:${String(minute).padStart(2, "0")}` }))}
          onChange={(minute) => onScheduleChange({ minute })}
        />
      </SentencePart>
    );
  }
  if (kind === "interval") {
    return (
      <RoutineSelect
        label="Interval"
        value={`${schedule.intervalValue}-${schedule.intervalUnit}`}
        options={INTERVAL_OPTIONS}
        onChange={(value) => {
          const option = INTERVAL_OPTIONS.find((item) => item.value === value) || INTERVAL_OPTIONS[2];
          onScheduleChange({ intervalValue: option.intervalValue, intervalUnit: option.intervalUnit });
        }}
      />
    );
  }
  if (kind === "weekly") {
    return (
      <SentencePart>
        <span className="routine-schedule__join">on</span>
        <RoutineSelect
          label="Weekday"
          value={schedule.weekday}
          options={weekdayOptions()}
          onChange={(weekday) => onScheduleChange({ weekday })}
        />
      </SentencePart>
    );
  }
  if (kind === "monthly") {
    return (
      <SentencePart>
        <span className="routine-schedule__join">on</span>
        <RoutineSelect
          label="Day of month"
          value={schedule.monthDay}
          options={monthDayOptions()}
          onChange={(monthDay) => onScheduleChange({ monthDay })}
        />
      </SentencePart>
    );
  }
  if (kind === "advanced") return null;
  return (
    <SentencePart>
      <span className="routine-schedule__join">at</span>
      <RoutineSelect
        label="Time"
        value={schedule.time}
        options={timeOptions()}
        onChange={(time) => onScheduleChange({ time })}
      />
    </SentencePart>
  );
}

export { RoutineEventMessage } from "./RoutineEventMessage.jsx";

export function RoutineList({ routines = [], onAdd, onEdit, heading = true }) {
  return (
    <>
      {heading && (
        <SectionHeading
          className="screen-routines__heading"
          action={<button className="icon-button" onClick={onAdd} aria-label="Add routine"><Plus size={20} /></button>}
        >Routines</SectionHeading>
      )}
      <div className="screen-routine-list">
        {routines.map((routine) => (
          <div className={`screen-routine${routine.enabled ? "" : " is-paused"}`} key={routine.id}>
            <button type="button" className="screen-routine__summary" onClick={() => onEdit(routine.id)}>
              <ClockCounterClockwise size={20} />
              <span>
                <strong>{routine.name.trim() || "New routine"}</strong>
                <small>{describeRoutineTiming(routine)}</small>
              </span>
            </button>
          </div>
        ))}
      </div>
    </>
  );
}

/**
 * Frequency, its detail controls, and the extra rows custom and advanced
 * schedules need. `selectClassName` restyles every select, such as inline words.
 */
export function ScheduleTiming({ routine, onChange, className = "", selectClassName = "", lead = null, now = new Date() }) {
  const schedule = routine.schedule;
  const change = (changes) => onChange({ schedule: { ...schedule, ...changes } });
  const needsTime = schedule.kind === "weekly" || schedule.kind === "monthly";
  return (
    <div className={`schedule-timing${className ? ` ${className}` : ""}`}>
      <div className="schedule-timing__line">
        <SentencePart>
          {lead}
          <RoutineSelect label="Frequency" className={selectClassName} value={schedule.kind} options={SCHEDULE_KINDS.map((kind) => ({ value: kind.id, label: kind.label }))} onChange={(kind) => change({ kind, ...(kind === "once" && (!normalizeRunAt(schedule.runAt) || new Date(schedule.runAt) <= now) ? { runAt: new Date(now.getTime() + 3600000).toISOString() } : {}) })} />
        </SentencePart>
        {secondaryControls(schedule, change)}
        {needsTime && (
          <SentencePart>
            <span className="routine-schedule__join">at</span>
            <RoutineSelect label="Time" className={selectClassName} value={schedule.time} options={timeOptions()} onChange={(time) => change({ time })} />
          </SentencePart>
        )}
      </div>
      {schedule.kind === "custom" && (
        <div className="routine-schedule__days" role="group" aria-label="Days">
          {weekdayOptions().map((day) => {
            const selected = (schedule.weekdays || []).includes(day.value);
            return (
              <button
                key={day.value}
                type="button"
                className={selected ? "is-selected" : ""}
                aria-pressed={selected}
                onClick={() => change({ weekdays: selected ? (schedule.weekdays || []).filter((value) => value !== day.value) : [...(schedule.weekdays || []), day.value] })}
              >
                {day.label.slice(0, 1)}
              </button>
            );
          })}
        </div>
      )}
      {schedule.kind === "advanced" && (
        <Input
          kind="short"
          mono
          className="routine-schedule__cron"
          aria-label="Cron"
          value={schedule.cron || routine.cron}
          placeholder="0 9 * * 1-5"
          spellCheck={false}
          onChange={(event) => change({ cron: event.target.value })}
        />
      )}
    </div>
  );
}

function EditorRow({ label, detail = "", toggle = false, children }) {
  return (
    <div className={`routine-editor__row${toggle ? " is-toggle" : ""}`}>
      {detail
        ? <span className="routine-editor__label">{label}<small>{detail}</small></span>
        : <span className="routine-editor__label">{label}</span>}
      {children}
    </div>
  );
}

/** One editor section: its title and hint on the left, its controls on the right. */
function EditorSection({ title, hint = "", children }) {
  return (
    <section className="routine-editor__group" aria-label={title}>
      <header className="routine-editor__group-head">
        <h3>{title}</h3>
        {hint && <p>{hint}</p>}
      </header>
      <div className="routine-editor__group-body">{children}</div>
    </section>
  );
}

function EditorSwitch({ on, label, onToggle }) {
  return (
    <MotionToggle type="button" className={`toggle${on ? " is-on" : ""}`} onClick={onToggle} aria-label={label}>
      <span />
    </MotionToggle>
  );
}

function nextRunLabel(routine, now) {
  if (!isValidSchedule(routine.schedule)) return { text: routine.schedule.kind === "once" ? "Choose a valid date and time" : "Enter a valid 5-field cron expression", tone: "error" };
  if (routine.completedAt) return { text: `Completed ${formatNextRun(new Date(routine.completedAt))}`, tone: "muted" };
  if (!routine.prompt.trim()) return { text: "Add instructions to schedule it", tone: "muted" };
  if (routine.schedule.kind === "once" && !routine.enabled && new Date(routine.schedule.runAt) <= now) return { text: "Choose a future date, or enable to run now", tone: "muted" };
  if (!routine.enabled) return { text: "Paused", tone: "muted" };
  const next = nextRoutineRun(routine, now);
  if (next && next <= now && routine.schedule.kind === "once") return { text: "Ready to run", tone: "muted" };
  return next ? { text: formatNextRun(next), tone: "" } : { text: "No upcoming run", tone: "muted" };
}

/**
 * The single-schedule editor, Title on the left from
 * /__qa/schedule-categories?section=editor: name and instructions, then
 * Category, Schedule, Where it runs, and Permissions sections. The schedule
 * reads as a sentence. `ownership` comes from `scheduleOwnership`; Permissions
 * shows only when the schedule runs in a codebase. `category` is
 * `{ categories }` for the pills, or null to hide them.
 */
export function RoutineEditor({ routine, owner, resolveDataRun, trackingAvailable = true, ownership = null, category = null, now = new Date(), onChange, onDelete, onTestRun, triggersAvailable = false }) {
  const next = nextRunLabel(routine, now);
  const isNew = routine.name === "New routine";
  const [pending, setPending] = useState("");
  const [slow, setSlow] = useState(false);
  const [switchError, setSwitchError] = useState("");
  const [formPicker, setFormPicker] = useState(false);
  const [slackPicker, setSlackPicker] = useState(false);
  const start = routine.trigger?.source || (formPicker ? "form" : slackPicker ? "slack" : "schedule");
  const shown = pending || start;

  /**
   * The tile and the panel under it change on click. The Laravel trigger is
   * created or removed behind them, a spinner shows only if that takes a
   * moment, and a failure puts the previous choice back.
   */
  async function changeStart(kind) {
    if (kind === shown || pending) return;
    setPending(kind);
    setSwitchError("");
    const slowTimer = setTimeout(() => setSlow(true), 250);
    try {
      if (routine.trigger) {
        await routineTriggers({ action: "delete", id: routine.trigger.id }).catch((error) => { if (error?.status !== 404) throw error; });
      }
      if (kind === "webhook") {
        const created = await routineTriggers({ action: "create", attributes: { name: routine.name || "Routine", source: "webhook", verification: "orbit" } });
        rememberTrigger(created.trigger);
        onChange({ trigger: { id: created.trigger.id, source: "webhook" } });
      } else if (routine.trigger) {
        onChange({ trigger: null });
      }
      setFormPicker(kind === "form");
      setSlackPicker(kind === "slack");
    } catch (error) {
      setSwitchError(triggerErrorMessage(error, "Outpost could not change how this routine starts."));
    } finally {
      clearTimeout(slowTimer);
      setSlow(false);
      setPending("");
    }
  }

  return (
    <div className="routine-editor routine-editor--page">
      <Input
        kind="title"
        className="routine-editor__name"
        aria-label="Name"
        value={isNew ? "" : routine.name}
        placeholder="Name this schedule"
        onChange={(event) => onChange({ name: event.target.value })}
        autoFocus={isNew && !routine.prompt}
      />
      <Input
        kind="long"
        className="routine-editor__instructions"
        aria-label="Instructions"
        rows={4}
        value={routine.prompt}
        placeholder="What should Outpost do when this runs?"
        onChange={(event) => onChange({ prompt: event.target.value })}
      />

      {category && (
        <EditorSection title="Category" hint="Groups this schedule on the Schedules page.">
          <CategoryPills value={routine.category} categories={category.categories} onChange={(name) => onChange({ category: name })} />
        </EditorSection>
      )}

      <EditorSection title="When it runs" hint="What starts it, and whether it is on.">
        {triggersAvailable && (
          <div className="routine-start" role="radiogroup" aria-label="Starts">
            {START_OPTIONS.map((option) => {
              // The tile selects as soon as it is clicked; its icon spins until the trigger is ready.
              const busy = slow && pending === option.value;
              const selected = option.value === shown;
              const Icon = busy ? CircleNotch : option.icon;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-busy={pending === option.value || undefined}
                  className={`routine-start__option${selected ? " is-selected" : ""}`}
                  onClick={() => changeStart(option.value)}
                >
                  <Icon size={16} weight={selected && !busy ? "fill" : "regular"} className={busy ? "is-spinning" : undefined} aria-hidden="true" />
                  <span className="routine-start__label">{option.label}</span>
                </button>
              );
            })}
          </div>
        )}
        {switchError && <p className="routine-editor__next is-error">{switchError}</p>}
        {shown === "schedule" ? (
          <>
            <div className="routine-editor__sentence">
              <ScheduleTiming routine={routine} onChange={onChange} now={now} className="is-inline" selectClassName="routine-editor__token" lead={<span className="routine-editor__sentence-lead">Runs</span>} />
            </div>
            <p className={`routine-editor__next${next.tone ? ` is-${next.tone}` : ""}`} role={next.tone === "error" ? "alert" : undefined}>
              <ClockCounterClockwise size={14} aria-hidden="true" />
              {next.tone ? next.text : `Next run ${next.text}`}
            </p>
            {routine.schedule.kind === "once" ? <p className="routine-editor__next">Times shown in {Intl.DateTimeFormat().resolvedOptions().timeZone}. Runs once, or when you reopen Outpost if it was closed.</p> : null}
          </>
        ) : (
          <RoutineTriggerSettings
            routine={routine}
            source={shown}
            onChange={(changes) => {
              onChange(changes);
              if (changes.trigger) {
                setFormPicker(false);
                setSlackPicker(false);
              }
            }}
          />
        )}
        {!routine.completedAt ? <EditorRow label="Active" toggle>
          <EditorSwitch on={routine.enabled} label="Active" onToggle={() => onChange({ enabled: !routine.enabled })} />
        </EditorRow> : <p className="routine-editor__next">Choose a new future date to schedule it again.</p>}
      </EditorSection>

      {ownership && (
        <EditorSection title="Where it runs" hint="Its Project, and whether it runs on Agent or in a folder.">
          <EditorRow label="Belongs to">
            <RoutineSelect label="Belongs to" value={ownership.value} options={ownership.options} onChange={(value) => ownership.onChange(value)} />
          </EditorRow>
          {ownership.runIn && (
            <EditorRow label="Runs in">
              <RoutineSelect
                label="Runs in"
                value={ownership.runIn.value}
                options={ownership.runIn.options}
                onChange={(runInCodebaseId) => ownership.onChange(ownership.value, { runInCodebaseId: runInCodebaseId === "work" ? "" : runInCodebaseId })}
              />
            </EditorRow>
          )}
        </EditorSection>
      )}

      {owner && (trackingAvailable || routine.tracking) && typeof window !== "undefined" && window.outpost?.projectData && (
        <EditorSection title="Data" hint="Share rows with other schedules and remember where this one stopped.">
          <RoutineData resolveDataRun={resolveDataRun} key={routine.id} routine={routine} owner={owner} onChange={onChange} />
        </EditorSection>
      )}

      {ownership?.inCodebase && (
        <EditorSection title="Permissions" hint="What an unattended run may do.">
          <EditorRow label="Commit and push" detail={routine.trigger ? "To the current branch. Webhook, form, and Slack text comes from outside Outpost, so only allow this for a branch you review before it ships. Force pushes, history rewrites, and branch changes stay blocked." : "To the current branch. Force pushes, history rewrites, and branch changes stay blocked."} toggle>
            <EditorSwitch on={routine.allowGitWrites} label="Commit and push" onToggle={() => onChange({ allowGitWrites: !routine.allowGitWrites })} />
          </EditorRow>
        </EditorSection>
      )}

      <div className="routine-editor__footer">
        <Button variant="secondary" size="sm" className="routine-editor__test" disabled={!routine.prompt.trim()} onClick={onTestRun}>
          <Play size={14} weight="fill" />Test run
        </Button>
        <Button variant="text" className="routine-editor__delete" onClick={onDelete}>Delete schedule</Button>
      </div>
    </div>
  );
}

function relativeTime(value, now = Date.now()) {
  const time = Date.parse(value || "");
  if (!Number.isFinite(time)) return "";
  const minutes = Math.round((now - time) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  return new Date(time).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

const EVENT_STATUS_LABELS = {
  pending: "Waiting",
  claimed: "Running",
  completed: "Done",
  failed: "Failed",
  rejected: "Rejected",
  ignored: "Skipped",
};

function CopyField({ label, value, secret = false }) {
  const [copied, setCopied] = useState(false);
  const [shown, setShown] = useState(!secret);
  async function copy() {
    await navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  }
  return (
    <div className="routine-trigger__copy">
      <Input kind="short" mono readOnly aria-label={label} value={shown ? value : "•".repeat(24)} onFocus={(event) => shown && event.target.select()} />
      {secret && <Button variant="secondary" size="sm" onClick={() => setShown((current) => !current)}>{shown ? "Hide" : "Show"}</Button>}
      <Button variant="secondary" size="sm" onClick={copy} aria-label={`Copy ${label}`}>
        {copied ? <Check size={14} weight="bold" /> : <Copy size={14} />}{copied ? "Copied" : "Copy"}
      </Button>
    </div>
  );
}

/**
 * Settings for a routine that starts from a webhook, a form, or Slack: the URL
 * and signing secret to give the sender, an optional event filter, the form to
 * watch, the Slack messages to watch, and the last few deliveries with why any
 * were refused.
 */
export function RoutineTriggerSettings({ routine, source: sourceProp = "", onChange }) {
  const source = sourceProp || routine.trigger?.source || "form";
  const trigger = routine.trigger?.source === source ? routine.trigger : null;
  const [detail, setDetail] = useState(() => (trigger ? triggerCache.get(trigger.id) || null : null));
  const [forms, setForms] = useState(() => formsCache);
  const [slackWorkspaces, setSlackWorkspaces] = useState(() => slackWorkspacesCache);
  const [slackEventDraft, setSlackEventDraft] = useState("");
  // Channel and word chips shown before Laravel confirms them, or that cannot save yet (no channels, no workspace).
  const [channelPicks, setChannelPicks] = useState(null);
  const [keywordPicks, setKeywordPicks] = useState(null);
  const [slackChannels, setSlackChannels] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [secretDraft, setSecretDraft] = useState("");
  const [eventsDraft, setEventsDraft] = useState(() => (detail?.trigger?.events || []).join(", "));
  const [chosenFormId, setChosenFormId] = useState("");
  const selectedFormId = chosenFormId || detail?.trigger?.form?.id || trigger?.formId || "";

  async function load() {
    if (!trigger?.id) return;
    try {
      const payload = await routineTriggers({ action: "get", id: trigger.id });
      triggerCache.set(trigger.id, payload);
      setDetail(payload);
      setEventsDraft((current) => current || (payload.trigger?.events || []).join(", "));
      setError("");
    } catch (loadError) {
      setError(triggerErrorMessage(loadError, "Outpost could not load this trigger."));
    }
  }

  useEffect(() => {
    const cached = trigger ? triggerCache.get(trigger.id) || null : null;
    setDetail(cached);
    setEventsDraft((cached?.trigger?.events || []).join(", "));
    setChannelPicks(null);
    setKeywordPicks(null);
    load();
    const timer = trigger?.id ? setInterval(load, 30000) : null;
    return () => timer && clearInterval(timer);
  }, [trigger?.id]);

  useEffect(() => {
    if (source !== "form" && source !== "slack") return;
    routineTriggers({ action: "list" })
      .then((payload) => {
        formsCache = Array.isArray(payload.forms) ? payload.forms : [];
        slackWorkspacesCache = Array.isArray(payload.slack_workspaces) ? payload.slack_workspaces : [];
        setForms(formsCache);
        setSlackWorkspaces(slackWorkspacesCache);
      })
      .catch((loadError) => {
        if (source === "form" ? !formsCache : !slackWorkspacesCache) setError(triggerErrorMessage(loadError, "Outpost could not load your forms and Slack workspaces."));
      });
  }, [source]);

  async function update(attributes) {
    setSaving(true);
    try {
      const payload = await routineTriggers({ action: "update", id: trigger.id, attributes });
      setDetail((current) => ({ ...current, trigger: payload.trigger }));
      if (payload.trigger?.source === "slack") onChange({ trigger: slackTriggerSnapshot(payload.trigger) });
      setError("");
      return true;
    } catch (saveError) {
      setError(triggerErrorMessage(saveError, "Outpost could not save this trigger."));
      return false;
    } finally {
      setSaving(false);
    }
  }

  /** The picker shows the new form at once; the old trigger is swapped for one on that form behind it. */
  async function chooseForm(formId) {
    if (formId === selectedFormId) return;
    const previous = chosenFormId;
    setChosenFormId(formId);
    setSaving(true);
    try {
      if (trigger?.id) await routineTriggers({ action: "delete", id: trigger.id }).catch(() => {});
      const payload = await routineTriggers({ action: "create", attributes: { name: routine.name || "Routine", source: "form", form_id: formId } });
      triggerCache.set(payload.trigger.id, { trigger: payload.trigger, recent_events: [] });
      onChange({ trigger: { id: payload.trigger.id, source: "form", formId: payload.trigger.form?.id || formId, formTitle: payload.trigger.form?.title || "" } });
      setError("");
    } catch (saveError) {
      setChosenFormId(previous);
      setError(triggerErrorMessage(saveError, "Outpost could not watch that form."));
    } finally {
      setSaving(false);
    }
  }

  const savedSlack = trigger ? detail?.trigger?.slack || null : null;
  const slackEvent = slackEventDraft || savedSlack?.event || "mention";
  const shownChannels = channelPicks ?? (savedSlack?.event === "channel_message" ? savedSlack.channels || [] : []);
  const shownKeywords = keywordPicks ?? savedSlack?.keywords ?? [];
  const slackConnectionId = savedSlack?.connection_id || "";

  /** The channels the user can pick from in the chosen workspace, read once per workspace. */
  useEffect(() => {
    if (source !== "slack" || slackEvent !== "channel_message" || !slackConnectionId) return undefined;
    const cached = slackChannelCache.get(slackConnectionId);
    setSlackChannels(cached || null);
    if (cached?.channels) return undefined;
    let cancelled = false;
    routineTriggers({ action: "slack_channels", slackWorkspace: slackConnectionId })
      .then((payload) => {
        const entry = { channels: Array.isArray(payload.channels) ? payload.channels : [] };
        slackChannelCache.set(slackConnectionId, entry);
        if (!cancelled) setSlackChannels(entry);
      })
      .catch((loadError) => {
        if (!cancelled) setSlackChannels({ error: triggerErrorMessage(loadError, "Outpost could not list your Slack channels.") });
      });
    return () => { cancelled = true; };
  }, [source, slackEvent, slackConnectionId]);

  /**
   * A Slack trigger belongs to one workspace; changing it swaps the trigger
   * for one there, like choosing another form. The event and words carry
   * over; channels belong to the old workspace, so they are picked again.
   */
  async function chooseSlackWorkspace(workspaceId) {
    if (workspaceId === slackConnectionId) return;
    setSaving(true);
    try {
      if (trigger?.id) await routineTriggers({ action: "delete", id: trigger.id }).catch(() => {});
      const payload = await routineTriggers({
        action: "create",
        attributes: {
          name: routine.name || "Routine",
          source: "slack",
          slack_workspace: workspaceId,
          slack_event: slackEvent === "channel_message" ? "mention" : slackEvent,
          ...(shownKeywords.length ? { keywords: shownKeywords } : {}),
        },
      });
      triggerCache.set(payload.trigger.id, { trigger: payload.trigger, recent_events: [] });
      setChannelPicks(null);
      setKeywordPicks(null);
      setSlackEventDraft(slackEvent === "channel_message" ? slackEvent : "");
      onChange({ trigger: slackTriggerSnapshot(payload.trigger) });
      setError("");
    } catch (saveError) {
      setError(triggerErrorMessage(saveError, "Outpost could not watch that Slack workspace."));
    } finally {
      setSaving(false);
    }
  }

  /** Channel posts need a channel first, so that choice waits for one before it saves. */
  function chooseSlackEvent(event) {
    if (!trigger || (event === "channel_message" && !shownChannels.length)) {
      setSlackEventDraft(event);
      return;
    }
    setSlackEventDraft("");
    setChannelPicks(null);
    update({ slack_event: event, ...(event === "channel_message" ? { slack_channels: shownChannels.map((channel) => channel.id) } : {}) });
  }

  async function changeSlackChannels(channels) {
    setChannelPicks(channels);
    if (!trigger || !channels.length) {
      setSlackEventDraft("channel_message");
      return;
    }
    if (await update({ slack_event: "channel_message", slack_channels: channels.map((channel) => channel.id) })) setSlackEventDraft("");
    setChannelPicks(null);
  }

  async function changeSlackKeywords(keywords) {
    setKeywordPicks(keywords);
    if (!trigger) return;
    await update({ keywords });
    setKeywordPicks(null);
  }

  const current = detail?.trigger;
  const verification = TRIGGER_VERIFICATIONS.find((option) => option.value === (current?.verification || "orbit")) || TRIGGER_VERIFICATIONS[0];
  const events = detail?.recent_events || [];
  const eventsLoaded = Array.isArray(detail?.recent_events);

  return (
    <div className="routine-trigger">
      {source === "form" && (
        <EditorRow label="Form">
          {!forms ? <TriggerSkeleton kind="field" />
            : forms.length === 0
              ? <p className="routine-trigger__hint">Create a form in a Project first, then come back to pick it.</p>
              : (
                <RoutineSelect
                  label="Form"
                  value={selectedFormId}
                  options={[...(selectedFormId ? [] : [{ value: "", label: "Choose a form" }]), ...forms.map((form) => ({ value: form.id, label: form.title }))]}
                  onChange={(formId) => formId && chooseForm(formId)}
                />
              )}
        </EditorRow>
      )}

      {source === "webhook" && !current && (
        <>
          <EditorRow label="URL" detail="Paste this into the service that sends the webhook."><TriggerSkeleton kind="field" /></EditorRow>
          <EditorRow label="Verified with"><TriggerSkeleton kind="field" /></EditorRow>
          <EditorRow label="Signing secret"><TriggerSkeleton kind="field" /></EditorRow>
        </>
      )}

      {source === "webhook" && current && (
        <>
          <EditorRow label="URL" detail="Paste this into the service that sends the webhook.">
            <CopyField label="Webhook URL" value={current.url || ""} />
          </EditorRow>
          <EditorRow label="Verified with">
            <RoutineSelect
              label="Verified with"
              value={verification.value}
              options={TRIGGER_VERIFICATIONS.map((option) => ({ value: option.value, label: option.label }))}
              onChange={(value) => update({ verification: value })}
            />
          </EditorRow>
          {verification.secret === "generated" && current.secret && (
            <EditorRow label="Signing secret" detail={verification.value === "github" ? "Paste it into the GitHub webhook's Secret field." : "Sign each call with it using the X-Orbit-Timestamp and X-Orbit-Signature headers."}>
              <CopyField label="Signing secret" value={current.secret} secret />
              <Button variant="text" className="routine-trigger__rotate" disabled={saving} onClick={() => update({ rotate_secret: true })}>Make a new secret</Button>
            </EditorRow>
          )}
          {verification.secret === "provider" && (
            <EditorRow label="Signing secret" detail={`Find it in ${verification.label}'s webhook settings.`}>
              <div className="routine-trigger__copy">
                <Input
                  kind="short"
                  mono
                  type="password"
                  aria-label="Signing secret"
                  value={secretDraft}
                  placeholder={current.needs_secret ? "Paste the signing secret" : "Saved. Paste a new one to replace it"}
                  onChange={(event) => setSecretDraft(event.target.value)}
                />
                <Button variant="secondary" size="sm" disabled={saving || secretDraft.trim().length < 8} onClick={async () => { if (await update({ secret: secretDraft.trim() })) setSecretDraft(""); }}>Save</Button>
              </div>
            </EditorRow>
          )}
          {verification.secret === "none" && (
            <p className="routine-trigger__hint">Anyone who has this URL can start a run. Pick the sender's signature instead when it offers one.</p>
          )}
          <EditorRow label="Only these events" detail="Leave empty to run for every event.">
            <Input
              kind="short"
              mono
              aria-label="Only these events"
              value={eventsDraft}
              placeholder="issue.opened, issue.reopened"
              onChange={(event) => setEventsDraft(event.target.value)}
              onBlur={() => {
                const next = eventsDraft.split(",").map((item) => item.trim()).filter(Boolean);
                if (next.join(",") !== (current.events || []).join(",")) update({ events: next });
              }}
            />
          </EditorRow>
        </>
      )}

      {source === "slack" && (
        <SlackTriggerSentence
          workspaces={slackWorkspaces}
          slack={savedSlack}
          event={slackEvent}
          channels={shownChannels}
          keywords={shownKeywords}
          channelChoices={slackChannels}
          onWorkspace={chooseSlackWorkspace}
          onEvent={chooseSlackEvent}
          onChannels={changeSlackChannels}
          onKeywords={changeSlackKeywords}
        />
      )}

      {current?.needs_secret && <p className="routine-editor__next is-error">Every call is refused until the signing secret is saved.</p>}
      {error && <p className="routine-editor__next is-error">{error}</p>}

      {(trigger?.id || source === "webhook") && (
        <EditorRow label={source === "form" ? "Recent submissions" : source === "slack" ? "Recent messages" : "Recent calls"}>
          {!eventsLoaded ? <TriggerSkeleton kind="rows" /> : events.length ? (
            <ul className="routine-trigger__events">
              {events.slice(0, 6).map((event) => (
                <li key={event.id} className={`is-${event.status}`}>
                  <span className="routine-trigger__status">{EVENT_STATUS_LABELS[event.status] || event.status}</span>
                  <span className="routine-trigger__event">{event.rejection || event.result?.summary?.split("\n")[0] || event.event || "Event"}</span>
                  {event.result?.url && <a href={event.result.url} target="_blank" rel="noreferrer">Open</a>}
                  <time dateTime={event.received_at}>{relativeTime(event.received_at)}</time>
                </li>
              ))}
            </ul>
          ) : (
            <p className="routine-trigger__hint">{source === "form" ? "No submissions yet." : source === "slack" ? "No messages yet." : "No calls yet."}</p>
          )}
        </EditorRow>
      )}
    </div>
  );
}

/**
 * Triggers and forms already fetched this session, so reopening a routine or
 * switching back shows its settings at once while a fresh copy loads.
 */
const triggerCache = new Map();
let formsCache = null;
let slackWorkspacesCache = null;

/** Channel lists already read this session, by Slack connection. */
const slackChannelCache = new Map();

/** The Slack sentence's wording for each event; "posts in" runs straight into the channel chips. */
const SLACK_SENTENCE_EVENTS = [
  { value: "mention", label: "someone @mentions you" },
  { value: "direct_message", label: "someone sends you a direct message" },
  { value: "channel_message", label: "someone posts in" },
];

/** A removable word or channel inside a sentence. */
function SentenceChip({ label, onRemove }) {
  return (
    <span className="routine-sentence-chip">
      {label}
      <button type="button" aria-label={`Remove ${label}`} onClick={onRemove}><X size={12} weight="bold" /></button>
    </span>
  );
}

/**
 * "+ channel" in the sentence: a menu under it lists the channels the user
 * belongs to, filtered by what they type. It stays open so several can be
 * picked in a row.
 */
function SlackChannelPicker({ choices, selected, onAdd }) {
  const { open, setOpen, portalPosition, rootRef, triggerRef, menuRef } = useScheduleMenu({ minWidth: 240 });
  const popupGroupId = useId();
  const [query, setQuery] = useState("");
  const needle = query.trim().replace(/^#+/, "").toLowerCase();
  const available = (choices?.channels || []).filter((channel) => !selected.some((item) => item.id === channel.id) && (!needle || channel.name.toLowerCase().includes(needle)));

  function add(channel) {
    onAdd(channel);
    setQuery("");
  }

  return (
    <span className="routine-channel-picker" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="routine-sentence-add"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <Plus size={12} weight="bold" aria-hidden="true" />{selected.length ? "channel" : "a channel"}
      </button>
      <MotionPresence exitToken="--dropdown-close-dur">{open && createPortal((
        <PopupSurface
          ref={menuRef}
          className="routine-select__menu routine-channel-picker__menu"
          groupId={popupGroupId}
          onRequestClose={() => setOpen(false)}
          style={portalPosition || { visibility: "hidden" }}
        >
          <input
            className="routine-channel-picker__search"
            aria-label="Find a channel"
            placeholder="Find a channel"
            value={query}
            autoFocus
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && available[0]) {
                event.preventDefault();
                add(available[0]);
              }
            }}
          />
          <div role="listbox" aria-label="Channels">
            {choices?.error ? <p className="routine-channel-picker__note is-error">{choices.error}</p>
              : !choices ? <p className="routine-channel-picker__note">Loading your channels</p>
                : available.length ? available.map((channel) => (
                  <button key={channel.id} type="button" role="option" aria-selected={false} onClick={() => add(channel)}>
                    <span>#{channel.name}</span>
                  </button>
                ))
                  : <p className="routine-channel-picker__note">{needle ? `No channel you belong to matches "${query.trim()}".` : "You have picked every channel you belong to."}</p>}
          </div>
        </PopupSurface>
      ), document.body)}</MotionPresence>
    </span>
  );
}

/** Words typed straight into the sentence. Enter or a comma adds one; Backspace in the empty box removes the last. */
function SentenceWords({ lead = null, words, onChange, autoFocus = false }) {
  const [draft, setDraft] = useState("");

  function commit(value = draft) {
    const next = [...words];
    for (const part of String(value).split(",")) {
      const word = part.trim().replace(/\s+/g, " ");
      if (word && !next.some((item) => item.toLowerCase() === word.toLowerCase())) next.push(word);
    }
    setDraft("");
    if (next.length !== words.length) onChange(next);
  }

  const chips = words.map((word) => <SentenceChip key={word} label={word} onRemove={() => onChange(words.filter((item) => item !== word))} />);
  const input = (
    <input
      className="routine-sentence-input"
      aria-label="Only with these words"
      value={draft}
      placeholder={words.length ? "+ word" : "a word"}
      autoFocus={autoFocus}
      size={Math.max(6, draft.length + 1)}
      onChange={(event) => (event.target.value.includes(",") ? commit(event.target.value) : setDraft(event.target.value))}
      onKeyDown={(event) => {
        if (event.key === "Enter" && draft.trim()) {
          event.preventDefault();
          commit();
        } else if (event.key === "Backspace" && !draft && words.length) {
          onChange(words.slice(0, -1));
        }
      }}
      onBlur={() => draft.trim() && commit()}
      />
  );
  // The lead stays on the line with the first word, or with the box when there are none yet.
  return chips.length
    ? <><SentencePart>{lead}{chips[0]}</SentencePart>{chips.slice(1)}{input}</>
    : <SentencePart>{lead}{input}</SentencePart>;
}

/**
 * The Slack part of a routine's trigger settings, as one sentence like the
 * schedule's: "Runs when someone posts in #billing on Acme and it says invoice".
 */
export function SlackTriggerSentence({ workspaces, slack, event, channels, keywords, channelChoices, onWorkspace, onEvent, onChannels, onKeywords }) {
  const [wordsOpen, setWordsOpen] = useState(false);
  if (!workspaces) return <TriggerSkeleton kind="field" />;
  const connected = workspaces.filter((workspace) => workspace.status === "connected");
  if (!slack && !connected.length) {
    return <p className="routine-trigger__hint">Connect Slack from the Slack page in Plugins, then come back to choose what starts this routine.</p>;
  }
  return (
    <>
      <div className="routine-editor__sentence routine-slack-sentence">
        <SentencePart>
          <span className="routine-editor__sentence-lead">Runs when</span>
          <RoutineSelect label="Runs when" value={event} options={SLACK_SENTENCE_EVENTS} onChange={(value) => value && onEvent(value)} />
        </SentencePart>
        {event === "channel_message" && (
          <>
            {channels.map((channel) => <SentenceChip key={channel.id} label={`#${channel.name}`} onRemove={() => onChannels(channels.filter((item) => item.id !== channel.id))} />)}
            {slack && <SlackChannelPicker choices={channelChoices} selected={channels} onAdd={(channel) => onChannels([...channels, channel])} />}
          </>
        )}
        <SentencePart>
          <span className="routine-editor__sentence-lead">on</span>
          <RoutineSelect
            label="Workspace"
            value={slack?.connection_id || ""}
            options={[
              ...(slack?.connection_id ? [] : [{ value: "", label: "choose a workspace" }]),
              ...(slack?.connection_id && !workspaces.some((workspace) => workspace.id === slack.connection_id) ? [{ value: slack.connection_id, label: slack.workspace || "Disconnected workspace" }] : []),
              ...connected.map((workspace) => ({ value: workspace.id, label: workspace.workspace })),
            ]}
            onChange={(value) => value && onWorkspace(value)}
          />
        </SentencePart>
        {keywords.length || wordsOpen ? (
          <SentenceWords lead={<span className="routine-editor__sentence-lead">and it says</span>} words={keywords} onChange={onKeywords} autoFocus={wordsOpen && !keywords.length} />
        ) : (
          <button type="button" className="routine-sentence-add is-quiet" onClick={() => setWordsOpen(true)}>
            <Plus size={12} weight="bold" aria-hidden="true" />only if it says certain words
          </button>
        )}
      </div>
      {slack && event === "channel_message" && !channels.length && <p className="routine-editor__next is-muted">Pick at least one channel to watch. Until then it keeps its last setting.</p>}
      {slack && slack.status !== "connected"
        ? <p className="routine-editor__next is-error">Reconnect {slack.workspace || "this workspace"} from the Slack page in Plugins. Until then this routine does not run.</p>
        : <p className="routine-trigger__hint">Your own messages never start it, so replies this routine posts as you cannot set it off again.</p>}
    </>
  );
}

function rememberTrigger(trigger) {
  if (trigger?.id) triggerCache.set(trigger.id, { trigger });
}

/** A placeholder shaped like the control that is still loading. */
function TriggerSkeleton({ kind = "field" }) {
  if (kind === "rows") {
    return (
      <div className="routine-trigger__skeleton-rows" aria-hidden="true">
        <span className="routine-trigger__skeleton" style={{ "--row": 0 }} />
        <span className="routine-trigger__skeleton" style={{ "--row": 1, width: "72%" }} />
      </div>
    );
  }
  return <span className="routine-trigger__skeleton is-field" role="status" aria-label="Loading" />;
}
