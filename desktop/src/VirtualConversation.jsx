import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { readChatReadingState, rememberChatReadingState } from "./chatReadingState.js";

function estimateTurnHeight(message) {
  const text = message?.text || message?.work?.finalText || "";
  return Math.min(1200, Math.max(80, 60 + Math.ceil(text.length / 90) * 24));
}

/** Only mounted turns are rendered; selected and focused turns stay mounted. */
export function VirtualConversation({ messages, identity, scrollerRef, turnsRef, controllerRef, lastUserMessageId, children, footer }) {
  const saved = useRef(readChatReadingState(`measurements:${identity}`));
  const [scrollMargin, setScrollMargin] = useState(0);
  const [retained, setRetained] = useState([]);
  const indices = useMemo(() => new Map(messages.map((message, index) => [String(message.id), index])), [messages]);
  const getItemKey = useCallback((index) => messages[index].id, [messages]);
  const rangeExtractor = useCallback((range) => {
    const result = new Set(defaultRangeExtractor(range));
    // Sending must be able to measure/lift the latest user turn before scrolling.
    const lastUser = indices.get(String(lastUserMessageId));
    if (lastUser !== undefined) result.add(lastUser);
    if (messages.length) result.add(messages.length - 1);
    for (const id of retained) {
      const index = indices.get(id);
      if (index !== undefined) result.add(index);
    }
    return [...result].sort((a, b) => a - b);
  }, [indices, lastUserMessageId, messages.length, retained]);
  const virtualizer = useVirtualizer({
    count: messages.length,
    getScrollElement: () => scrollerRef.current,
    getItemKey,
    estimateSize: (index) => estimateTurnHeight(messages[index]),
    overscan: 6,
    rangeExtractor,
    scrollMargin,
    anchorTo: "end",
    // The viewport owns bottom-follow and the authored user-send lift.
    followOnAppend: false,
    initialMeasurementsCache: saved.current?.items || [],
    initialRect: { width: 800, height: 800 },
    initialOffset: () => readChatReadingState(`scroll:${identity}`)?.scrollTop ?? Math.max(0, messages.reduce((height, message) => height + estimateTurnHeight(message), 0) - 600),
  });

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    const turns = turnsRef.current;
    if (!scroller || !turns) return undefined;
    const update = () => setScrollMargin(turns.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [scrollerRef, turnsRef]);

  useLayoutEffect(() => {
    const controller = {
      indexAtOffset: (offset) => virtualizer.getVirtualItemForOffset(offset)?.index ?? 0,
      indexForId: (id) => indices.get(String(id)),
      offsetForId: (id) => {
        const index = indices.get(String(id));
        return index === undefined ? null : virtualizer.getMeasurements()[index]?.start ?? null;
      },
    };
    controllerRef.current = controller;
  }, [virtualizer, identity, indices, controllerRef, scrollerRef]);

  useLayoutEffect(() => () => {
    rememberChatReadingState(`measurements:${identity}`, { items: virtualizer.takeSnapshot() });
    controllerRef.current = null;
  }, [virtualizer, identity, controllerRef]);

  useEffect(() => {
    const root = turnsRef.current;
    function turnId(node) {
      const element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
      const row = element?.closest("[data-virtual-turn]");
      return row && root?.contains(row) ? row.dataset.virtualMessageId : null;
    }
    function retainSelection() {
      const selection = document.getSelection();
      const anchor = selection?.isCollapsed ? undefined : indices.get(turnId(selection?.anchorNode));
      const focus = selection?.isCollapsed ? undefined : indices.get(turnId(selection?.focusNode));
      const next = [];
      if (anchor !== undefined && focus !== undefined) {
        for (let index = Math.min(anchor, focus); index <= Math.max(anchor, focus); index += 1) next.push(String(messages[index].id));
      }
      const focused = turnId(document.activeElement);
      if (focused !== null && !next.includes(focused)) next.push(focused);
      setRetained((previous) => previous.length === next.length && previous.every((id, position) => id === next[position]) ? previous : next);
    }
    retainSelection();
    document.addEventListener("selectionchange", retainSelection);
    document.addEventListener("focusin", retainSelection);
    document.addEventListener("focusout", retainSelection);
    return () => {
      document.removeEventListener("selectionchange", retainSelection);
      document.removeEventListener("focusin", retainSelection);
      document.removeEventListener("focusout", retainSelection);
    };
  }, [turnsRef, indices, messages]);

  return (
    <div ref={turnsRef} className="conversation__turns">
      <div className="conversation__virtual-content" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map((item) => (
          <div key={item.key} ref={virtualizer.measureElement} data-index={item.index} data-virtual-turn="" data-virtual-message-id={messages[item.index].id} className="conversation__virtual-turn" style={{ transform: `translateY(${item.start - scrollMargin}px)` }}>
            {children(messages[item.index], item.index)}
          </div>
        ))}
      </div>
      {footer}
    </div>
  );
}
