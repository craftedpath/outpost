import { CaretDown, Globe, Plus, TerminalWindow } from "@phosphor-icons/react";
import { useEffect, useId, useRef, useState } from "react";
import { CloudMark } from "./CloudMark.jsx";
import { MotionMatrix, MotionPresence } from "./Motion";
import { PopupSurface } from "./PopupSurface";
import { archivedChatHistory, groupChatHistory } from "./chatHistory";

function ChatHistoryItemMeta({ item }) {
  return (
    <span className="chat-history__item-meta">
      {item.working ? <MotionMatrix variant="orbit" className="chat-history__working" role="status" aria-label="Working" /> : null}
      {item.statusLabel && <span className={`chat-history__status${item.statusLabel === "Failed" ? " is-failed" : ""}`}>{item.statusLabel}</span>}
      {item.cloud ? <CloudMark /> : null}
      {item.liveBrowser ? <span className="chat-history__live is-live" aria-label="Browser open"><Globe size={12} /></span> : null}
      {item.liveTerminal ? <span className="chat-history__live is-live" aria-label="Terminal open"><TerminalWindow size={12} /></span> : null}
      <span className="chat-history__item-age">{item.age}</span>
      {item.unread ? <span className="chat-history__unread" aria-label="Unread" /> : null}
    </span>
  );
}

export function ChatHistoryMenu({ title, threads = [], archives = [], decorateThreads, onNewChat, newChatDisabled = false, onOpenThread, onRestoreArchive, now }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const menuId = useId();
  const groups = open ? groupChatHistory(decorateThreads ? decorateThreads(threads) : threads, now || new Date()) : [];
  const archived = open ? archivedChatHistory(decorateThreads ? decorateThreads(archives) : archives, now || new Date()) : [];

  useEffect(() => {
    if (!open) return undefined;
    menuRef.current?.querySelector('[role="menuitem"]')?.focus();
    function closeOutside(event) {
      if (!rootRef.current?.contains(event.target) && !menuRef.current?.contains(event.target)) setOpen(false);
    }
    function closeOnEscape(event) {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    }
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  function moveFocus(event) {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const buttons = [...menuRef.current.querySelectorAll('[role="menuitem"]')];
    if (!buttons.length) return;
    const current = buttons.indexOf(document.activeElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : event.key === "ArrowDown" ? (current + 1) % buttons.length : (current - 1 + buttons.length) % buttons.length;
    buttons[next]?.focus();
  }

  function choose(action) {
    setOpen(false);
    action?.();
  }

  return (
    <div className={`chat-history${open ? " is-open" : ""}`} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="chat-history__trigger"
        onClick={() => setOpen((current) => !current)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`${title}. Open chat history`}
        title="Chat history"
      >
        <strong>{title}</strong>
        <CaretDown size={12} weight="bold" aria-hidden="true" />
      </button>
      <MotionPresence exitToken="--dropdown-close-dur">{open && (
        <PopupSurface
          className="chat-history__surface"
          id={menuId}
          ref={menuRef}
          role="menu"
          aria-label="Chat history"
          onKeyDown={moveFocus}
          onRequestClose={() => setOpen(false)}
        >
          <div className="chat-history__heading">Chat history</div>
          <button
            type="button"
            className="chat-history__new"
            role="menuitem"
            disabled={newChatDisabled}
            onClick={() => choose(onNewChat)}
          >
            <Plus size={16} weight="bold" aria-hidden="true" />
            <span>New chat</span>
          </button>
          {groups.length === 0 && archived.length === 0 ? (
            <div className="chat-history__empty">No previous chats</div>
          ) : groups.map((group) => (
            <section className="chat-history__group" key={group.id} aria-label={group.label}>
              <div className="chat-history__group-label">{group.label}</div>
              {group.items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`chat-history__item${item.current ? " is-current" : ""}${item.unread ? " is-unread" : ""}`}
                  role="menuitem"
                  aria-current={item.current ? "true" : undefined}
                  onClick={() => choose(item.current ? null : () => onOpenThread?.(item.id))}
                >
                  <span className="chat-history__item-title">{item.title}</span>
                  <ChatHistoryItemMeta item={item} />
                </button>
              ))}
            </section>
          ))}
          {archived.length > 0 && (
            <section className="chat-history__group chat-history__group--archived" aria-label="Closed">
              <div className="chat-history__group-label">Closed <span>deleted after 30 days</span></div>
              {archived.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`chat-history__item is-archived${item.unread ? " is-unread" : ""}`}
                  role="menuitem"
                  title="Restore this chat"
                  onClick={() => choose(() => onRestoreArchive?.(item.id))}
                >
                  <span className="chat-history__item-title">{item.title}</span>
                  <ChatHistoryItemMeta item={item} />
                </button>
              ))}
            </section>
          )}
        </PopupSurface>
      )}</MotionPresence>
    </div>
  );
}
