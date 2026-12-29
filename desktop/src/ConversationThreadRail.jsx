import { memo, useEffect, useMemo, useState } from "react";
import { conversationIsNearBottom, conversationTopInset, scrollTurnToTop } from "./conversationScroll.js";

function railSelector(targetId) {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") return `[data-thread-rail-id="${CSS.escape(targetId)}"]`;
  return `[data-thread-rail-id="${String(targetId).replace(/"/g, "")}"]`;
}

function activeExchangeForScroll(scroller, exchanges, controller) {
  if (!scroller || !exchanges.length) return null;
  if (conversationIsNearBottom(scroller)) return exchanges[exchanges.length - 1].targetId;
  if (controller) {
    const index = controller.indexAtOffset(scroller.scrollTop + conversationTopInset(scroller) + 140);
    let low = 0;
    let high = exchanges.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (controller.indexForId(exchanges[middle].targetId) <= index) low = middle;
      else high = middle - 1;
    }
    return exchanges[low].targetId;
  }
  const scrollerRect = scroller.getBoundingClientRect();
  const anchor = conversationTopInset(scroller) + 140;
  let active = exchanges[0].targetId;
  for (const exchange of exchanges) {
    const node = scroller.querySelector(railSelector(exchange.targetId));
    if (!node) continue;
    if (node.getBoundingClientRect().top - scrollerRect.top <= anchor) active = exchange.targetId;
    else break;
  }
  return active;
}

function ConversationThreadRailView({ scrollerRef, exchanges = [], controllerRef, onNavigate }) {
  const [activeId, setActiveId] = useState(exchanges[0]?.targetId || null);
  const [hoveredIndex, setHoveredIndex] = useState(-1);

  useEffect(() => {
    setActiveId((current) => (exchanges.some((exchange) => exchange.targetId === current) ? current : exchanges[0]?.targetId || null));
  }, [exchanges]);

  useEffect(() => {
    const scroller = scrollerRef?.current;
    if (!scroller || exchanges.length < 2) return undefined;
    let frame = 0;
    const update = () => {
      frame = 0;
      const next = activeExchangeForScroll(scroller, exchanges, controllerRef?.current);
      setActiveId((current) => (next && next !== current ? next : current));
    };
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(update);
    };
    update();
    scroller.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      scroller.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [scrollerRef, exchanges, controllerRef]);

  const jumpToExchange = useMemo(() => (targetId) => {
    const scroller = scrollerRef?.current;
    if (!scroller || !targetId) return;
    if (onNavigate) {
      setActiveId(targetId);
      onNavigate(targetId);
      return;
    }
    const node = scroller.querySelector(railSelector(targetId));
    if (!node) return;
    setActiveId(targetId);
    scrollTurnToTop(scroller, node, { smooth: true });
  }, [scrollerRef, onNavigate]);

  if (exchanges.length < 2) return null;

  return (
    <nav className="thread-rail" aria-label="Thread contents">
      <div className="thread-rail__track">
        {exchanges.map((exchange, index) => {
          const distance = hoveredIndex >= 0 ? Math.abs(index - hoveredIndex) : -1;
          const className = [
            "thread-rail__tick",
            exchange.targetId === activeId ? "is-current" : "",
            index === hoveredIndex ? "is-hot" : "",
            distance === 1 ? "is-near" : "",
            distance === 2 ? "is-warm" : "",
          ].filter(Boolean).join(" ");
          return (
            <button
              key={exchange.id}
              type="button"
              className={className}
              aria-label={`Jump to ${exchange.title}`}
              onMouseEnter={() => setHoveredIndex(index)}
              onMouseLeave={() => setHoveredIndex((current) => (current === index ? -1 : current))}
              onFocus={() => setHoveredIndex(index)}
              onBlur={() => setHoveredIndex((current) => (current === index ? -1 : current))}
              onClick={() => jumpToExchange(exchange.targetId)}
            >
              <span className="thread-rail__mark" aria-hidden="true" />
              {index === hoveredIndex && (
                <span className="thread-rail__card" role="tooltip">
                  <strong>{exchange.title}</strong>
                  {exchange.excerpt ? <span>{exchange.excerpt}</span> : null}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </nav>
  );
}

// Most streaming edits leave the compact rail previews unchanged.
export const ConversationThreadRail = memo(ConversationThreadRailView, (before, after) => {
  if (before.scrollerRef !== after.scrollerRef || before.controllerRef !== after.controllerRef || before.onNavigate !== after.onNavigate) return false;
  const previous = before.exchanges || [];
  const next = after.exchanges || [];
  return previous.length === next.length && previous.every((entry, index) => {
    const other = next[index];
    return entry.id === other.id && entry.targetId === other.targetId && entry.title === other.title && entry.excerpt === other.excerpt;
  });
});
