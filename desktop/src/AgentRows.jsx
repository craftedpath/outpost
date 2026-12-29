import { useMemo } from "react";
import { CheckCircle, CirclesFour, FileText, FolderOpen, Globe, MagnifyingGlass, PencilSimple, Robot, Sparkle, TerminalWindow, Warning, Wrench, XCircle } from "@phosphor-icons/react";
import { MessageText } from "./MessageText";
import { DomeMark } from "./DomeMark.jsx";
import { MotionMatrix } from "./Motion.jsx";
import { agentElapsedMilliseconds, agentGroupHeadline, agentRowDetail, formatElapsed, workToolPresentation } from "./workTranscript.js";

const stepIcons = { command: TerminalWindow, file: FileText, folder: FolderOpen, search: MagnifyingGlass, web: Globe, edit: PencilSimple, tool: Wrench, integration: CirclesFour, skill: Sparkle, agent: Robot };

/** One step a subagent took, as a quiet single line. */
export function AgentStep({ step, working = true }) {
  const { icon, verb, target, path, text } = workToolPresentation({ ...step, type: "tool" });
  const Icon = stepIcons[icon] || Wrench;
  const status = step.status === "in_progress" ? working ? "Running" : "Interrupted" : step.status === "failed" ? "Failed" : "";
  return (
    <div className={`agent-row__step is-${step.status}`} title={step.error || (path ? `${verb} ${path}` : text)}>
      <Icon size={14} />
      <span className="agent-row__step-text">{verb}{target ? <> <span className="agent-row__step-target">{target}</span></> : null}</span>
      {status ? <span className="agent-row__step-status">{status}</span> : null}
    </div>
  );
}

/** The sidebar's working matrix while an agent runs, then how it ended. */
function AgentMark({ item, running }) {
  if (running) return <MotionMatrix variant="orbit" className="agent-group__matrix" role="status" aria-label="Working" />;
  if (item.status === "completed") return <CheckCircle size={14} weight="fill" className="agent-group__done" aria-label="Done" />;
  if (item.status === "failed") return <XCircle size={14} weight="fill" className="agent-group__failed" aria-label="Failed" />;
  return <Warning size={14} className="agent-group__stopped" aria-label="Stopped" />;
}

function AgentBody({ item, working, bots, onOpenCodeFile, onOpenLink }) {
  const report = useMemo(() => (item.output ? { id: `${item.id}-report`, author: "bot", text: item.output } : null), [item.id, item.output]);
  const steps = item.steps || [];
  return (
    <div className="agent-group__body">
      {steps.length ? <div className="agent-group__steps">{steps.map((step) => <AgentStep key={step.id} step={step} working={working} />)}</div> : null}
      {report ? <div className="agent-group__report"><MessageText message={report} bots={bots} onOpenCodeFile={onOpenCodeFile} onOpenLink={onOpenLink} /></div> : null}
      {item.error && !report ? <p className="agent-group__error">{item.error}</p> : null}
      {!steps.length && !report && !item.error ? <p className="agent-group__empty">No steps yet.</p> : null}
    </div>
  );
}

/**
 * Subagents started together: the logo, working until they have all
 * finished, then one row per agent like a sidebar thread. The mark, each row's
 * icon, and the guide line between them share one column. A row opens to its
 * steps and report.
 */
export function AgentGroup({ items, working = false, disclosures = {}, onDisclosure = () => {}, now = Date.now(), bots, onOpenCodeFile, onOpenLink }) {
  const isRunning = (item) => item.status === "in_progress" && working;
  const running = items.filter(isRunning).length;
  const elapsed = Math.max(0, ...items.map((item) => agentElapsedMilliseconds(item, now)));
  return (
    <div className="agent-group">
      <div className="agent-group__head">
        <span className="agent-group__mark"><DomeMark small working={running > 0} /></span>
        <span className={`agent-group__headline${running ? " is-shimmer" : ""}`}>{agentGroupHeadline(items, working)}</span>
        <span className="agent-group__time">{formatElapsed(elapsed)}</span>
      </div>
      <div className="agent-group__rows">
        {items.map((item) => {
          const key = `agent:${item.id}`;
          const open = Boolean(disclosures[key]);
          const live = isRunning(item);
          const failed = item.status === "failed";
          return (
            <div key={item.id} className={`agent-group__item${open ? " is-open" : ""}`}>
              <button type="button" className="agent-group__row" aria-expanded={open} title={item.detail} onClick={() => onDisclosure(key, !open)}>
                <span className="agent-group__rail">
                  <i className="agent-group__line is-top" />
                  <span className="agent-group__icon"><AgentMark item={item} running={live} /></span>
                  <i className="agent-group__line is-bottom" />
                </span>
                <span className="agent-group__copy">
                  <span className="agent-group__title">{item.detail}</span>
                  <span className={`agent-group__detail${failed ? " is-failed" : ""}`}>
                    <span>{item.agentType && item.agentType !== "general-purpose" ? item.agentType : "Agent"}</span>
                    <span aria-hidden="true">·</span>
                    <span className="agent-group__step">{agentRowDetail(item, live)}</span>
                  </span>
                </span>
                <span className="agent-group__row-time">{formatElapsed(agentElapsedMilliseconds(item, now))}</span>
              </button>
              {open ? <AgentBody item={item} working={working} bots={bots} onOpenCodeFile={onOpenCodeFile} onOpenLink={onOpenLink} /> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
