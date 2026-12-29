import { createContext, memo, useContext, useEffect, useId, useMemo, useState } from "react";
import { Browser, CaretRight, CirclesFour, FileText, FolderOpen, Globe, ImageSquare, MagnifyingGlass, PencilSimple, Robot, Sparkle, SpeakerHigh, TerminalWindow, Warning, Wrench } from "@phosphor-icons/react";
import { PlanCard } from "./PlanCard.jsx";
import { AgentGroup } from "./AgentRows.jsx";
import { Button } from "./Button";
import { GeneratedImages } from "./GeneratedImages.jsx";
import { generatedImageCalls, withoutGeneratedImages } from "./generatedImages.js";
import { ImageLightbox, useImageLightbox } from "./ImageLightbox.jsx";
import { imageDisplaySrc } from "./imageLibrary.js";
import { FileLink, MessageFileRootContext, MessageText, useLocalImageSource } from "./MessageText";
import { sameMentionBots } from "./messageMentions";
import { workDurationMilliseconds, workDuration, workFinalText, workHistoryGroups, workStatusPresentation, toolGroupIcon, toolGroupSummary, workTimeline, workToolPresentation } from "./workTranscript.js";

import { readChatReadingState, rememberChatReadingState } from "./chatReadingState.js";

function useDisclosureState(identity) {
  const [state, setState] = useState(() => readChatReadingState(identity) || {});
  function update(key, value) {
    setState((current) => {
      const next = { ...current, [key]: value };
      rememberChatReadingState(identity, next);
      return next;
    });
  }
  return [state, update];
}

function RememberedDetails({ state, onChange, children, ...props }) {
  // A virtualized row can unmount before the browser dispatches toggle.
  // Save the click immediately, leaving nested command disclosures independent.
  return <details {...props} open={Boolean(state)} onClick={(event) => {
    if (event.target.closest("summary")?.parentElement !== event.currentTarget) return;
    event.preventDefault();
    onChange(!state);
  }} onToggle={(event) => {
    if (event.target === event.currentTarget && event.currentTarget.open !== Boolean(state)) onChange(event.currentTarget.open);
  }}>{children}</details>;
}

/**
 * MessageText is memoized on message identity. Work items keep their identity
 * until they change, so each commentary item maps to one stable bot message.
 */
const commentaryMessages = new WeakMap();

function commentaryMessage(item) {
  let message = commentaryMessages.get(item);
  if (!message) {
    message = { ...item, author: "bot" };
    commentaryMessages.set(item, message);
  }
  return message;
}

/**
 * Draws a canvas card from its chat message id. The chat provides it, since
 * the card's open state and publication live there; transcripts without it
 * (QA pages) skip the card.
 */
export const WorkCanvasContext = createContext(null);

/** A canvas card at the point in the run where the agent presented it. */
function InlineCanvas({ messageId }) {
  const renderCanvas = useContext(WorkCanvasContext);
  const card = renderCanvas?.(messageId);
  return card ? <div className="work-transcript__canvas">{card}</div> : null;
}

const toolIcons = { command: TerminalWindow, file: FileText, folder: FolderOpen, search: MagnifyingGlass, web: Globe, edit: PencilSimple, tool: Wrench, image: ImageSquare, sound: SpeakerHigh, integration: CirclesFour, browser: Browser, skill: Sparkle, agent: Robot };

/** `recovered` marks a failed step in a run that still finished: a gray warning triangle, not a red Failed. */
function ToolAction({ item, working, recovered = false, onOpenCodeFile, state, onChange }) {
  const { icon, text, verb, target, path } = workToolPresentation(item);
  const Icon = toolIcons[icon] || Wrench;
  const quiet = recovered && item.status === "failed";
  const status = item.status === "in_progress" ? working ? "Running" : "Interrupted" : item.status === "failed" && !quiet ? "Failed" : item.status === "interrupted" ? "Interrupted" : "";
  return <RememberedDetails state={state} onChange={onChange} className={`work-transcript__tool is-${item.status}${quiet ? " is-quiet" : ""}`}>
    <summary title={path ? `${verb} ${path}` : text}><Icon size={16} /><span className="work-transcript__tool-description">{verb}{target ? <> <span className={`work-transcript__tool-target${path ? " is-file" : ""}`}>{target}</span></> : null}</span>
      {status && <span className="work-transcript__tool-status">{status}</span>}
      {quiet && <Warning size={14} weight="bold" className="work-transcript__tool-warning" role="img" aria-label="Error" />}
    </summary>
    <div className="work-transcript__tool-result">
      <div className="work-transcript__tool-meta">
        {Number.isFinite(item.durationMs) && <span>{(item.durationMs / 1000).toFixed(1)}s</span>}
        {item.filePath && onOpenCodeFile && <button type="button" onClick={() => onOpenCodeFile(item.filePath)}>Open file / changes</button>}
      </div>
      {item.error && <p className="work-transcript__error">{item.error}</p>}
      {item.diff && <pre>{item.diff}</pre>}
      {item.output ? <pre>{item.output}</pre> : !item.diff && <p>{item.status === "in_progress" ? "Waiting for output…" : "No output recorded for this action."}</p>}
      {item.outputTruncated && <small>Output shortened to 20,000 characters.</small>}
    </div>
  </RememberedDetails>;
}

function GroupIcon({ items }) {
  const Icon = toolIcons[toolGroupIcon(items)] || Wrench;
  return <Icon size={16} />;
}

function ViewedThumb({ item, index, fileRoot, register, onOpen, onSource }) {
  const { path, target } = workToolPresentation(item);
  // The copy saved when the Read finished, which survives the agent deleting or overwriting
  // its scratch file. Views from before that copy existed still read the path from disk.
  const saved = item.dataUrl ? imageDisplaySrc(item.dataUrl) : "";
  // The Read can show before the file exists, when a screenshot command runs in the same turn,
  // so a failed load waits for the step to finish and tries again.
  const pending = item.status === "in_progress";
  const fromDisk = useLocalImageSource(saved ? "" : path, fileRoot, item.status);
  const { source, failed } = saved ? { source: saved, failed: false } : fromDisk;
  useEffect(() => { onSource(index, source); }, [index, onSource, source]);
  if (failed && !pending) return <span className="work-transcript__thumb is-missing" title={path}>{target}</span>;
  return (
    <button type="button" className="work-transcript__thumb" title={path} aria-label={`View ${target}`} onClick={() => onOpen(index)} disabled={!source}>
      {source ? <img ref={register(index)} src={source} alt={target} /> : <span className="work-transcript__thumb-loading" aria-hidden="true" />}
    </button>
  );
}

/** The images an agent looked at, as thumbnails that open in the thread lightbox. */
function ViewedImages({ items }) {
  const fileRoot = useContext(MessageFileRootContext);
  const lightbox = useImageLightbox();
  const [sources, setSources] = useState({});
  const onSource = useMemo(() => (index, source) => setSources((current) => (current[index] === source ? current : { ...current, [index]: source })), []);
  // The lightbox steps through the images that have loaded; `original` maps back to each thumbnail.
  const loaded = items.flatMap((item, index) => {
    const { path, target } = workToolPresentation(item);
    return sources[index] ? [{ src: sources[index], alt: target, name: target, localPath: path, fileRoot, original: index }] : [];
  });
  const getSource = (index) => lightbox.getSource(loaded[index]?.original);
  return (
    <div className="work-transcript__thumbs">
      {items.map((item, index) => <ViewedThumb key={item.id} item={item} index={index} fileRoot={fileRoot} register={lightbox.register} onOpen={(original) => lightbox.open(loaded.findIndex((image) => image.original === original))} onSource={onSource} />)}
      {loaded[lightbox.openIndex] ? <ImageLightbox images={loaded} index={lightbox.openIndex} onIndex={lightbox.open} getSource={getSource} onClose={lightbox.close} /> : null}
    </div>
  );
}

const SHOWN_SOUNDS = 6;

/** Finished sounds, each a caption over the same player a linked audio file gets. */
function GeneratedSounds({ items, showAll, onShowAll }) {
  const shown = showAll ? items : items.slice(0, SHOWN_SOUNDS);
  return <div className="work-transcript__sounds">
    {shown.map((item) => <FileLink key={item.id} path={item.audio.path}>{item.audio.prompt}</FileLink>)}
    {items.length > SHOWN_SOUNDS && <button type="button" className="work-transcript__filter" onClick={() => onShowAll(!showAll)}>{showAll ? "Show fewer sounds" : `Show all ${items.length} sounds`}</button>}
  </div>;
}

/** `agentsView` swaps how subagent groups draw; only `/__qa/subagents` passes one. */
function WorkTranscriptView({ message, active = false, bots, onOpenCodeFile, onOpenLink, onContinue, agentsView: AgentsView = AgentGroup }) {
  const work = message.work;
  const finalText = workFinalText(message);
  const working = active && work.status === "working";
  // A segment settled by a steer can still have tools finishing in the live run.
  const toolsRunning = active && ["working", "steered"].includes(work.status);
  // Images from generate_image show from the moment each call starts; the answer then skips the ones already shown.
  const imageCalls = useMemo(() => generatedImageCalls(work, { running: toolsRunning }), [work, toolsRunning]);
  const imagePaths = imageCalls.filter((call) => call.phase === "done" || call.phase === "deleted").map((call) => call.path || call.src);
  const answerText = withoutGeneratedImages(finalText, imagePaths);
  const answerMessage = useMemo(() => ({ ...message, text: answerText }), [message, answerText]);
  const live = working && !finalText;
  const interrupted = !active && work.status === "working";
  const [disclosures, updateDisclosure] = useDisclosureState(`work:${message.runId || message.id}:${work.startedAt}`);
  const { expanded = null, showAllTools = false, failuresOnly = false } = disclosures;
  const setExpanded = (value) => updateDisclosure("expanded", value);
  const setShowAllTools = (value) => updateDisclosure("showAllTools", value);
  const setFailuresOnly = (value) => updateDisclosure("failuresOnly", value);
  const failedCount = work.items.filter((item) => item.type === "tool" && item.status === "failed").length;
  // A run that finished worked around its failed steps, so they read as history, not problems to review.
  // Runs that failed or stopped keep them red, since they likely explain the outcome.
  const recoveredErrors = work.status === "completed";
  const [now, setNow] = useState(Date.now);
  const disclosureId = useId();
  const status = workStatusPresentation(work);
  // Running subagents show their own live step in their rows, so the status line would repeat it.
  const hasPlan = Boolean(work.plan?.steps?.length);
  const planActive = hasPlan && work.plan.steps.some((step) => step.status !== "done");
  const statusVisible = live && !work.streamingText && status.icon !== "agent";
  const showStatus = statusVisible && !planActive;
  const StatusIcon = status.icon ? toolIcons[status.icon] : null;
  // History in chunks, with each image batch and canvas card between them where the run made it.
  const timeline = useMemo(() => {
    const entries = workTimeline(work, imageCalls);
    if (entries[0]?.type !== "history") entries.unshift({ type: "history", id: "history-start", items: [] });
    if (entries.at(-1)?.type !== "history") entries.push({ type: "history", id: "history-end", items: [] });
    return entries.map((entry) => entry.type === "history" ? { ...entry, groups: workHistoryGroups(entry) } : entry);
  }, [work, imageCalls]);
  const lastHistoryIndex = timeline.findLastIndex((entry) => entry.type === "history");
  const groups = timeline.flatMap((entry) => entry.groups || []).filter((group) => !showStatus || group.id !== status.sourceItemId);
  const hasTools = work.items.some((item) => item.type === "tool");
  const showWork = !finalText || hasTools;
  const open = expanded ?? (live || interrupted || work.status === "failed" || work.status === "stopped");
  const label = interrupted || work.status === "stopped" ? "Stopped after" : work.status === "failed" ? "Failed after" : live ? "Working for" : "Worked for";
  const duration = workDuration(work, interrupted ? work.updatedAt : now);
  const showDuration = workDurationMilliseconds(work, interrupted ? work.updatedAt : now) >= 5000;
  const showHeader = hasTools && (!live || showDuration);
  const visibleGroups = (entry) => entry.groups
    .filter((group) => !showStatus || group.id !== status.sourceItemId)
    .filter((group) => !failuresOnly || (["tools", "agents"].includes(group.type) && group.items.some((item) => item.status === "failed")));
  const shownHistory = timeline.map((entry, index) => {
    if (entry.type !== "history" || !showWork) return false;
    const first = index === 0;
    return (first && (showHeader || failedCount > 0)) || visibleGroups(entry).length > 0 || (index === lastHistoryIndex && showStatus);
  });
  const panelIds = timeline.flatMap((entry, index) => shownHistory[index] ? [`${disclosureId}-${index}`] : []);

  useEffect(() => {
    if (!live) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [live]);

  const renderGroup = (group) => group.type === "message"
    ? <div key={group.id} className="work-transcript__commentary"><MessageText message={commentaryMessage(group)} bots={bots} onOpenCodeFile={onOpenCodeFile} onOpenLink={onOpenLink} /></div>
    : group.type === "agents"
    ? <AgentsView key={group.id} items={group.items} working={toolsRunning} disclosures={disclosures} onDisclosure={updateDisclosure} now={now} bots={bots} onOpenCodeFile={onOpenCodeFile} onOpenLink={onOpenLink} />
    : group.type === "images"
    ? <RememberedDetails key={group.id} state={disclosures[`group:${group.id}`]} onChange={(value) => updateDisclosure(`group:${group.id}`, value)} className="work-transcript__tools">
      <summary><ImageSquare size={16} /><span>{toolGroupSummary(group.items)}</span><CaretRight size={12} className="work-transcript__tools-chevron" /></summary>
      <ViewedImages items={group.items} />
    </RememberedDetails>
    : <RememberedDetails key={group.id} state={disclosures[`group:${group.id}`]} onChange={(value) => updateDisclosure(`group:${group.id}`, value)} className="work-transcript__tools">
      <summary><GroupIcon items={group.items} /><span>{toolGroupSummary(group.items)}</span><CaretRight size={12} className="work-transcript__tools-chevron" /></summary>
      <div className="work-transcript__tool-details">{(failuresOnly ? group.items.filter((item) => item.status === "failed") : showAllTools ? group.items : group.items.slice(-8)).map((item) => <ToolAction key={item.id} item={item} working={toolsRunning} recovered={recoveredErrors} onOpenCodeFile={onOpenCodeFile} state={disclosures[`tool:${item.id}`]} onChange={(value) => updateDisclosure(`tool:${item.id}`, value)} />)}{!failuresOnly && group.items.length > 8 && <button type="button" className="work-transcript__filter" onClick={() => setShowAllTools(!showAllTools)}>{showAllTools ? "Show recent actions" : `Show all ${group.items.length} actions`}</button>}</div>
    </RememberedDetails>;

  return <div className="work-transcript">
    {timeline.map((entry, index) => {
      if (entry.type === "images") return <div key={entry.id} className="work-transcript__images"><GeneratedImages calls={entry.calls} /></div>;
      if (entry.type === "sounds") return <GeneratedSounds key={entry.id} items={entry.items} showAll={disclosures[`sounds:${entry.id}`]} onShowAll={(value) => updateDisclosure(`sounds:${entry.id}`, value)} />;
      if (entry.type === "canvas") return <InlineCanvas key={entry.id} messageId={entry.messageId} />;
      if (!shownHistory[index]) return null;
      const first = index === 0;
      // Only the first chunk carries the toggle; the others follow it, so Worked for opens and closes the whole history.
      return <section key={entry.id} className={`work-transcript__work t-acc${first ? showHeader ? "" : " work-transcript__work--early" : " work-transcript__work--more"}`} data-open={String(open)}>
        {first && showHeader && <button type="button" className="work-transcript__toggle" aria-expanded={open} aria-controls={panelIds.join(" ")} onClick={() => setExpanded(!open)}>
          <span aria-live="off">{showDuration ? `${label} ${duration}` : work.status === "failed" ? "Work failed" : work.status === "stopped" || interrupted ? "Work stopped" : "Activity"}</span><CaretRight size={14} className="work-transcript__chevron" />
        </button>}
        <div id={`${disclosureId}-${index}`} className="t-acc-panel" aria-hidden={!open} inert={!open || undefined}>
          <div className="t-acc-panel-inner">
            <div className="work-transcript__history">
              {first && failedCount > 0 && <button type="button" className="work-transcript__filter" onClick={() => setFailuresOnly(!failuresOnly)}>{failuresOnly ? "Show all actions" : recoveredErrors ? "Show errors" : "Show failed actions"}</button>}
              {visibleGroups(entry).map(renderGroup)}
              {index === lastHistoryIndex && showStatus && <div role="status" className="work-transcript__status" title={status.text}>{StatusIcon && <StatusIcon size={16} />}<span>{status.text}</span></div>}
            </div>
          </div>
        </div>
      </section>;
    })}
    {hasPlan && <PlanCard work={work} live={working} status={statusVisible ? status : null} disclosures={disclosures} onChange={updateDisclosure} />}
    {failedCount > 0 && !open && !recoveredErrors && <button type="button" className="work-transcript__failure-summary" onClick={() => { setExpanded(true); setFailuresOnly(true); groups.filter((group) => group.type === "tools" && group.items.some((item) => item.status === "failed")).forEach((group) => updateDisclosure(`group:${group.id}`, true)); }}>
      {failedCount} {failedCount === 1 ? "action failed" : "actions failed"} · Review
    </button>}
    {(interrupted || ["failed", "stopped"].includes(work.status)) && <div className={`work-transcript__recovery${work.status === "failed" ? " is-failed" : ""}`} role="status">
      <span className="work-transcript__recovery-copy">
        <strong>{work.status === "failed" ? "Response failed" : "Response interrupted"}</strong>
        <small>{work.status === "failed" ? work.error || "Outpost could not finish this response." : "Your partial response is preserved."}</small>
      </span>
      {onContinue && <Button size="sm" className="work-transcript__recovery-action" onClick={onContinue}>Continue</Button>}
    </div>}
    {answerText && <div className={`work-transcript__answer${showWork ? "" : " work-transcript__answer--only"}`}><MessageText message={answerMessage} bots={bots} onOpenCodeFile={onOpenCodeFile} onOpenLink={onOpenLink} /></div>}
  </div>;
}

/**
 * Settled turns skip rendering while another turn streams or the composer
 * changes. `onContinue` must be a stable callback; only its presence is compared.
 */
export const WorkTranscript = memo(WorkTranscriptView, (previous, next) => (
  previous.message === next.message
  && previous.active === next.active
  && previous.onOpenCodeFile === next.onOpenCodeFile
  && previous.onOpenLink === next.onOpenLink
  && previous.onContinue === next.onContinue
  && previous.agentsView === next.agentsView
  && sameMentionBots(previous.bots, next.bots)
));
