import { useState } from "react";
import { BookOpenText, Browsers, CaretRight, CheckCircle, CircleNotch, Command, Globe, ListBullets, XCircle } from "@phosphor-icons/react";
import { activityStatusKind } from "./activityStack";
import { readChatReadingState, rememberChatReadingState } from "./chatReadingState.js";

export function ActivityStack({ activities = [], progress = [], working = false, workingLabel = "", workingText = "Working...", placement = "stack", children = null, readingKey }) {
  const [expanded, setExpanded] = useState(() => readChatReadingState(readingKey)?.expanded || false);
  const hasActivities = activities.length > 0;
  const journal = working && progress.length ? progress : [];
  const heading = journal.length ? (
    <span
      className="activity-stack__heading is-working is-journal"
      role="status"
      aria-label={workingLabel || undefined}
    >
      <span className="activity-stack__journal">
        {journal.map((entry, index) => {
          const last = index === journal.length - 1;
          return (
            <span
              key={`${entry.kind}-${index}`}
              className={`activity-stack__line activity-stack__line--${entry.kind}${last && entry.text === "Thinking..." ? " is-shimmer" : ""}`}
            >
              <span>{entry.text}</span>
              {entry.insertions > 0 ? <span className="activity-stack__delta">+{entry.insertions}</span> : null}
            </span>
          );
        })}
      </span>
      {hasActivities ? <CaretRight className="activity-stack__chevron is-shimmer" size={10} weight="bold" aria-hidden="true" /> : null}
    </span>
  ) : (
    <span
      className={`activity-stack__heading${working ? " is-working" : ""}`}
      role={working && !hasActivities ? "status" : undefined}
      aria-label={working && !hasActivities ? workingLabel || undefined : undefined}
    >
      <span className="activity-stack__lead">
        {working ? null : (
          <ListBullets className="activity-stack__icon" size={12} weight="bold" aria-hidden="true" />
        )}
        <span className={`activity-stack__summary${working ? " is-shimmer" : ""}`}>{working ? workingText : "Activity"}</span>
        {hasActivities ? <CaretRight className={`activity-stack__chevron${working ? " is-shimmer" : ""}`} size={10} weight="bold" aria-hidden="true" /> : null}
      </span>
    </span>
  );
  const lead = hasActivities ? (
    <button
      type="button"
      className="activity-stack__toggle"
      aria-expanded={expanded}
      aria-label={working ? workingLabel || "Working" : undefined}
      onClick={() => setExpanded((value) => {
        rememberChatReadingState(readingKey, { expanded: !value });
        return !value;
      })}
    >
      {heading}
    </button>
  ) : heading;
  const disclosure = hasActivities ? (
    <div className="activity-stack__disclosure t-acc-panel" aria-hidden={!expanded} inert={!expanded || undefined}>
      <div className="t-acc-panel-inner">
        <div className="activity-stack__items">
          {activities.map((activity) => (
            <div className="activity-row" key={activity.id}>
              <span className={`activity-row__icon activity-row__icon--${activity.kind}`}>
                {activity.kind === "search" ? <Globe size={16} /> : activity.kind === "command" ? <Command size={16} /> : activity.kind === "skill" ? <BookOpenText size={16} /> : <Browsers size={16} />}
              </span>
              <span className="activity-row__copy"><strong>{activity.label}</strong><span>{activity.detail}</span></span>
              {activityStatusKind(activity.status) === "completed" ? <CheckCircle size={18} weight="fill" className="is-complete" /> : activityStatusKind(activity.status) === "failed" ? <XCircle size={18} weight="fill" className="is-failed" /> : <CircleNotch size={18} className="is-spinning" />}
            </div>
          ))}
        </div>
      </div>
    </div>
  ) : null;

  return (
    <section data-open={String(expanded)} className={`activity-stack t-acc${placement === "footer" ? " activity-stack--footer" : ""}${expanded ? " is-expanded" : ""}${working ? " is-working" : ""}`}>
      {typeof children === "function" ? children(lead) : lead}
      {disclosure}
    </section>
  );
}
