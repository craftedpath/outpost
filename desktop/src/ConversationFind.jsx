import { useEffect, useMemo, useRef, useState } from "react";
import { CaretDown, CaretUp, X } from "@phosphor-icons/react";
import { Input } from "./Input";
import { findConversationMessages } from "./conversationSearch.js";

export function ConversationFind({ messages, onNavigate, scrollerRef }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [position, setPosition] = useState(0);
  const input = useRef(null);
  const matches = useMemo(() => findConversationMessages(messages, query), [messages, query]);
  useEffect(() => {
    function onKeyDown(event) {
      // Embedded inspectors retain their own find shortcut.
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        setOpen(true);
        requestAnimationFrame(() => { input.current?.focus(); input.current?.select(); });
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  useEffect(() => {
    if (open && matches.length) onNavigate(matches[position % matches.length], { smooth: false });
  }, [matches, position, open, onNavigate]);
  function close() { setOpen(false); scrollerRef.current?.focus({ preventScroll: true }); }
  function move(delta) { if (matches.length) setPosition((current) => (current + delta + matches.length) % matches.length); }
  if (!open) return null;
  return <div className="conversation-find" role="search" aria-label="Find in conversation">
    <Input ref={input} kind="search" size="sm" aria-label="Find in conversation" placeholder="Find in conversation" value={query} onChange={(event) => { setQuery(event.target.value); setPosition(0); }} onKeyDown={(event) => {
      if (event.key === "Escape") { event.stopPropagation(); close(); }
      if (event.key === "Enter") { event.preventDefault(); move(event.shiftKey ? -1 : 1); }
    }} />
    <span role="status">{matches.length ? `${position % matches.length + 1} / ${matches.length}` : "0 matches"}</span>
    <button type="button" className="icon-button" aria-label="Previous match" disabled={!matches.length} onClick={() => move(-1)}><CaretUp size={14} /></button>
    <button type="button" className="icon-button" aria-label="Next match" disabled={!matches.length} onClick={() => move(1)}><CaretDown size={14} /></button>
    <button type="button" className="icon-button" aria-label="Close find" onClick={close}><X size={14} /></button>
  </div>;
}
