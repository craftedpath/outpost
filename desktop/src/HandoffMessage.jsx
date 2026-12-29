import { AppHeader } from "./AppHeader";
import { useState } from "react";
import { ArrowsLeftRight, CaretDown, Lock } from "@phosphor-icons/react";
import { Button } from "./Button";
import { MessageText } from "./MessageText";
import { handoffEventText } from "./mentionUtils";

function HandoffProvenance({ children }) {
  return (
    <span className="handoff-provenance">
      <span className="handoff-provenance__copy">{children}</span>
    </span>
  );
}

export function HandoffSourceMessage({ message, onOpen }) {
  const hasResult = message.handoffStatus === "failed" && Boolean(message.text);
  return (
    <article className={`handoff-source handoff-source--${message.handoffStatus || "queued"}`}>
      <button
        type="button"
        className="handoff-source__event"
        onClick={() => onOpen?.(message)}
        aria-label={`Open chat with ${message.targetBotName}`}
      >
        <HandoffProvenance>
          {handoffEventText(message.targetBotName, message.handoffStatus, message.handoff?.intent)}
        </HandoffProvenance>
      </button>
      {hasResult && <div className="handoff-source__result">{message.text}</div>}
    </article>
  );
}

function batchLabel(messages) {
  const count = messages.length;
  const failed = messages.filter((message) => message.handoffStatus === "failed").length;
  const completed = messages.filter((message) => message.handoffStatus === "completed").length;
  const running = messages.some((message) => ["queued", "running", "needs-input"].includes(message.handoffStatus));
  if (failed) return failed === count ? `${count} teammates need attention` : `${failed} of ${count} teammates need attention`;
  if (running) return `${count} teammates working`;
  if (completed === count) return `${count} teammates replied`;
  return `Messaged ${count} teammates`;
}

export function HandoffBatchMessage({ messages = [], onOpen }) {
  const [expanded, setExpanded] = useState(false);
  const hasRunning = messages.some((message) => ["queued", "running"].includes(message.handoffStatus));
  return (
    <article className={`handoff-batch${expanded ? " is-expanded" : ""}${hasRunning ? " is-running" : ""}`}>
      <button
        type="button"
        className="handoff-batch__toggle"
        onClick={() => setExpanded((current) => !current)}
        aria-expanded={expanded}
        aria-label={`${batchLabel(messages)}. ${expanded ? "Hide" : "Show"} individual handoffs`}
      >
        <span className="handoff-batch__copy">{batchLabel(messages)}</span>
        <CaretDown className="handoff-batch__chevron" size={14} weight="bold" aria-hidden="true" />
      </button>
      <div className="handoff-batch__disclosure" aria-hidden={!expanded}>
        <div className="handoff-batch__list">
          {messages.map((message) => {
            return (
              <div className={`handoff-batch__item handoff-source--${message.handoffStatus || "queued"}`} key={message.id}>
                <button
                  type="button"
                  className="handoff-batch__item-button"
                  onClick={() => onOpen?.(message)}
                  aria-label={`Open chat with ${message.targetBotName}`}
                >
                  <HandoffProvenance>
                    {handoffEventText(message.targetBotName, message.handoffStatus, message.handoff?.intent)}
                  </HandoffProvenance>
                </button>
                {message.handoffStatus === "failed" && message.text ? <div className="handoff-batch__error">{message.text}</div> : null}
              </div>
            );
          })}
        </div>
      </div>
    </article>
  );
}

export function HandoffInboundMessage({ message, sourceBot, onOpen }) {
  const [expanded, setExpanded] = useState(false);
  const sourceName = message.handoff?.sourceBotName || sourceBot.name;
  return (
    <article className={`handoff-inbound${expanded ? " is-expanded" : ""}`}>
      <button
        type="button"
        className="handoff-inbound__toggle"
        onClick={() => {
          if (onOpen) {
            onOpen(message);
            return;
          }
          setExpanded((current) => !current);
        }}
        aria-expanded={expanded}
        aria-label={`Open message from ${sourceName}`}
      >
        <HandoffProvenance>
          <span>Message from </span><strong>{sourceName}</strong>
        </HandoffProvenance>
        {!onOpen && <CaretDown className="handoff-inbound__chevron" size={14} weight="bold" aria-hidden="true" />}
      </button>
      {!onOpen && <div className="handoff-inbound__disclosure" aria-hidden={!expanded}>
        <div className="handoff-inbound__card">
          <div className="handoff-inbound__prompt"><MessageText message={message} bots={[sourceBot]} /></div>
          {message.time ? <span className="handoff-inbound__prompt-time">{message.time}</span> : null}
        </div>
      </div>}
    </article>
  );
}

export function HandoffPeek({ open, sourceBot, targetBot, bots = [], messages = [], onClose }) {
  if (!open || !sourceBot || !targetBot) return null;
  return (
    <div
      className="handoff-peek-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
      <div className="handoff-peek" role="dialog" aria-modal="true" aria-label={`Chat between ${sourceBot.name} and ${targetBot.name}`}>
        <AppHeader className="handoff-peek__header">
          <span className="handoff-peek__party">
            <strong>{sourceBot.name}</strong>
          </span>
          <ArrowsLeftRight className="handoff-peek__swap" size={14} weight="bold" aria-hidden="true" />
          <span className="handoff-peek__party">
            <strong>{targetBot.name}</strong>
          </span>
        </AppHeader>
        <section className="handoff-peek__thread" aria-label="Private teammate messages" tabIndex={0}>
          {messages.length ? messages.map((item, index) => (
            <article className="handoff-peek__message" key={item.id || `${item.fromId}-${index}`}>
              <div className="handoff-peek__author">{item.fromName}</div>
              <div className="handoff-peek__row">
                <div className="handoff-peek__bubble">
                  <MessageText
                    message={{ author: "bot", text: item.text, botId: item.fromId, detectMentions: false }}
                    bots={bots.length ? bots : [sourceBot, targetBot]}
                  />
                </div>
              </div>
            </article>
          )) : <p className="handoff-peek__empty">No messages yet.</p>}
        </section>
        <footer className="handoff-peek__footer">
          <span className="handoff-peek__lock"><Lock size={14} weight="bold" aria-hidden="true" />This chat is view-only</span>
          <Button onClick={onClose}>Close Chat</Button>
        </footer>
      </div>
    </div>
  );
}
