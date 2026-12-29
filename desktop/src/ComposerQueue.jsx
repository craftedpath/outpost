import { useEffect, useRef, useState } from "react";
import { ArrowBendDownRight, ArrowUp, DotsThree, PencilSimple, Trash, X } from "@phosphor-icons/react";
import { MessageAttachments } from "./MessageAttachments";
import { ChatQuotes } from "./ChatQuotes.jsx";
import { canEditQueuedMessageText } from "./composerEntities.js";
import { queuedMessageTiming } from "./composerSendAction.js";
import { PopupMenu } from "./PopupMenu";

function QueuedMessageEditor({ item, onSave, onCancel }) {
  const [value, setValue] = useState(item.text || "");
  const inputRef = useRef(null);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }, []);

  function handleKeyDown(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
      return;
    }
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      onSave(value);
    }
  }

  return (
    <div className="composer-queue__item is-editing">
      <div className="composer-queue__body">
        <ChatQuotes quotes={item.quotes} compact />
        <MessageAttachments files={item.attachments} compact />
        <textarea
          ref={inputRef}
          className="composer-queue__input"
          rows={1}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={handleKeyDown}
          aria-label="Edit queued message"
        />
      </div>
      <div className="composer-queue__edit-actions">
        <button type="button" className="composer-queue__steer" onClick={onCancel}>Cancel</button>
        <button type="button" className="composer-queue__save" onClick={() => onSave(value)}>Save</button>
      </div>
    </div>
  );
}

export function ComposerQueue({ items = [], working = false, locked = false, paused = false, onRemove, onSendNow, onSaveEdit, onMoveToFront, onClear, onEditingChange }) {
  const [editingId, setEditingId] = useState(null);

  useEffect(() => {
    if (editingId && !items.some((item) => item.id === editingId)) setEditingId(null);
  }, [editingId, items]);

  useEffect(() => {
    onEditingChange?.(editingId);
  }, [editingId, onEditingChange]);

  useEffect(() => () => onEditingChange?.(null), [onEditingChange]);

  if (!items.length) return null;
  const status = locked || paused ? queuedMessageTiming({ working, locked, paused }) : "";

  return (
    <section className="composer-queue" aria-label={`${items.length} queued ${items.length === 1 ? "message" : "messages"}`}>
      <header className="composer-queue__header">
        <span className="composer-queue__count">{items.length} Queued</span>
        {status ? <span className="composer-queue__status">{status}</span> : null}
        <button type="button" className="composer-queue__icon composer-queue__clear" onClick={onClear} aria-label="Clear queued messages"><X size={16} /></button>
      </header>
      <div className="composer-queue__list">
        {items.map((item, index) => item.id === editingId ? (
          <QueuedMessageEditor
            key={item.id}
            item={item}
            onCancel={() => setEditingId(null)}
            onSave={(text) => {
              onSaveEdit(item.id, text);
              setEditingId(null);
            }}
          />
        ) : (
          <div className="composer-queue__item" key={item.id}>
            <div className="composer-queue__body">
              <ChatQuotes quotes={item.quotes} compact />
              <MessageAttachments files={item.attachments} compact />
              {item.text ? <span className="composer-queue__text">{item.text}</span> : null}
            </div>
            <button type="button" className="composer-queue__steer" onClick={() => onSendNow(item.id)} disabled={locked}>
              {working ? "Steer" : "Send"}
            </button>
            <button type="button" className="composer-queue__icon" onClick={() => setEditingId(item.id)} disabled={!canEditQueuedMessageText(item)} aria-label={`Edit queued message: ${item.text}`}><PencilSimple size={16} /></button>
            <button type="button" className="composer-queue__icon" onClick={() => onRemove(item.id)} aria-label={`Remove queued message: ${item.text}`}><Trash size={16} /></button>
            <PopupMenu
              label={`Queued message options for ${item.text}`}
              portal
              surfaceClassName="composer-queue__popup"
              items={[
                { id: "next", label: "Move to front", icon: ArrowUp, disabled: index === 0, onSelect: () => onMoveToFront(item.id) },
                { id: "send", label: working ? "Steer now" : "Send now", icon: ArrowBendDownRight, disabled: locked, onSelect: () => onSendNow(item.id) },
              ]}
              trigger={(triggerProps) => <button type="button" {...triggerProps} className="composer-queue__icon" aria-label={`More options for queued message: ${item.text}`}><DotsThree size={18} weight="bold" /></button>}
            />
          </div>
        ))}
      </div>
    </section>
  );
}
