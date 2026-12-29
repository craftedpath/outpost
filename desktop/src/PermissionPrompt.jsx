import { useEffect, useId, useRef, useState } from "react";
import { ArrowElbowDownLeft, Globe, X } from "@phosphor-icons/react";
import { citationFaviconUrl } from "../electron/ai/search-citations.mjs";
import { choiceLetter } from "./choicePrompt";
import { scheduleMotionExit } from "./motionTiming";

export const PERMISSION_ALLOW_ONCE = "Allow";
export const PERMISSION_ALLOW_CHAT_LABEL = "Allow for this chat";
export const PERMISSION_ALWAYS_LABEL = "Always allow";
export const PERMISSION_DENY = "Deny";

/** A site or origin as a favicon chip, without the scheme. */
function SiteChip({ value }) {
  const url = /^https?:\/\//i.test(value) ? value : `https://${value}`;
  const [iconFailed, setIconFailed] = useState(false);
  const icon = citationFaviconUrl({ url });
  return (
    <span className="permission-ask__chip">
      {icon && !iconFailed ? <img src={icon} alt="" onError={() => setIconFailed(true)} /> : <Globe size={14} aria-hidden="true" />}
      <span>{value.replace(/^https?:\/\//i, "")}</span>
    </span>
  );
}

/**
 * A live tool permission, drawn as the ask_user question card (.decision-window) and taking the composer's place
 * until the user answers (chosen at /__qa/agent-popups). A site shows as a favicon chip,
 * a command or path as a code block, and the saved grant's label sits in gray under "Allow for this chat" and
 * "Always allow". Nothing is focused on arrival. Enter anywhere outside a text field allows once and Escape denies;
 * risky calls (destructive, credentials, outside writes) need a click. "Always allow" only appears when the grants
 * may be saved for every chat. A pick fills its row and draws a check, then answers after --decision-pick-dur
 * (at once under reduced motion), so the user sees which answer registered.
 *
 * @param {{prompt: object, onAnswer: (label: string) => void}} props
 */
export function PermissionPrompt({ prompt, onAnswer }) {
  const titleId = useId();
  const rootRef = useRef(null);
  const view = prompt?.permission || {};
  const choices = prompt?.choices || [];
  const grants = Array.isArray(view.grants) ? view.grants : [];
  const canAllowChat = choices.includes(PERMISSION_ALLOW_CHAT_LABEL) && grants.length > 0;
  const canAlwaysAllow = choices.includes(PERMISSION_ALWAYS_LABEL) && view.standing === true && grants.length > 0;
  const enterAllows = view.risky !== true;
  const grantSummary = grants.map((grant) => grant.label).join("; ");
  const rows = Array.isArray(view.rows) ? view.rows : [];
  const namesTarget = rows.some((row) => row.kind === "url" || row.label === "Command" || row.label === "Path");
  const showDetail = Boolean(prompt?.detail) && !namesTarget;
  const [picked, setPicked] = useState("");
  const pickedRef = useRef("");
  const cancelPickRef = useRef(null);
  useEffect(() => () => cancelPickRef.current?.(), []);

  function answer(label) {
    if (pickedRef.current) return;
    pickedRef.current = label;
    setPicked(label);
    cancelPickRef.current = scheduleMotionExit(() => onAnswer(label), "--decision-pick-dur");
  }

  useEffect(() => {
    function handleKeyDown(event) {
      if (event.defaultPrevented || event.isComposing) return;
      const target = event.target;
      const typing = target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
      if (typing && !rootRef.current?.contains(target)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        answer(PERMISSION_DENY);
      } else if (enterAllows && event.key === "Enter" && !event.shiftKey && !(target instanceof HTMLButtonElement)) {
        event.preventDefault();
        answer(PERMISSION_ALLOW_ONCE);
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  });

  const options = [
    { answer: PERMISSION_ALLOW_ONCE, label: "Allow once", hint: enterAllows ? <kbd aria-label="Return"><ArrowElbowDownLeft size={12} weight="bold" aria-hidden="true" /></kbd> : null },
    canAllowChat ? { answer: PERMISSION_ALLOW_CHAT_LABEL, label: "Allow for this chat", scope: grantSummary } : null,
    canAlwaysAllow ? { answer: PERMISSION_ALWAYS_LABEL, label: "Always allow", scope: grantSummary } : null,
    { answer: PERMISSION_DENY, label: "Deny", hint: <kbd>Esc</kbd> },
  ].filter(Boolean);
  // Short text (a tool or app name) is a chip; a sentence, such as Claude Code's "Why" or the reviewer's reason, wraps as gray text.
  const isSentence = (row) => row.kind === "text" && (String(row.value).length > 48 || /\s\S+\s\S+\s\S+\s/.test(String(row.value)));
  const chips = rows.filter((row) => row.kind === "url" || (row.kind === "text" && !isSentence(row)));
  const sentences = rows.filter(isSentence);
  const code = rows.filter((row) => row.kind === "code");

  return (
    <article className="composer-choice permission-ask" aria-label={prompt?.askingBotName ? `Permission request from ${prompt.askingBotName}` : view.category || "Permission request"}>
      <section ref={rootRef} className={`decision-window${picked ? " is-answering" : ""}`} role="alertdialog" aria-labelledby={titleId}>
        <header className="decision-window__header">
          <p id={titleId} className="decision-window__title">{prompt?.text}</p>
          <button type="button" className="decision-window__close" onClick={() => answer(PERMISSION_DENY)} aria-label="Deny">
            <X size={14} weight="bold" />
          </button>
        </header>
        {chips.length || code.length || sentences.length || showDetail ? (
          <div className="decision-window__content permission-ask__content">
            {chips.map((row) => (row.kind === "text"
              ? <span key={`${row.label}:${row.value}`} className="permission-ask__chip" title={row.label}><span>{row.value}</span></span>
              : <SiteChip key={`${row.label}:${row.value}`} value={String(row.value)} />))}
            {code.map((row) => <pre key={`${row.label}:${row.value}`} className="decision-window__detail" aria-label={row.label}>{row.value}</pre>)}
            {sentences.map((row) => <p key={`${row.label}:${row.value}`} className="permission-ask__sentence" title={row.label}>{row.value}</p>)}
            {showDetail ? <p className="permission-ask__sentence">{prompt.detail}</p> : null}
          </div>
        ) : null}
        <div className="decision-window__options">
          {options.map((option, index) => (
            <button key={option.answer} type="button" className={`decision-window__option${picked === option.answer ? " is-picked" : ""}`} onClick={() => answer(option.answer)} title={option.scope ? `Saves: ${option.scope}` : undefined}>
              <span className="decision-window__badge" aria-hidden="true">{choiceLetter(index)}</span>
              <span className="decision-window__label permission-ask__label">
                <span>{option.label}</span>
                {option.scope ? <span className="permission-ask__scope">{option.scope}</span> : null}
              </span>
              {option.hint}
            </button>
          ))}
        </div>
      </section>
    </article>
  );
}
