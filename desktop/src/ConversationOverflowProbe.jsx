import { useEffect, useState } from "react";

/**
 * Temporary dev-only diagnostic. When the conversation's content is wider than
 * the section (real horizontal overflow) or carries a stray scroll offset, a
 * red chip names the widest offender so layout bugs are observable on screen.
 * Shipped only under import.meta.env.DEV; delete after diagnosis.
 */
export function ConversationOverflowProbe({ scrollerRef }) {
  const [report, setReport] = useState(null);

  useEffect(() => {
    if (!import.meta.env.DEV) return undefined;
    const timer = window.setInterval(() => {
      const section = scrollerRef?.current;
      if (!section) {
        setReport((current) => (current ? null : current));
        return;
      }
      const client = section.clientWidth;
      const scroll = section.scrollWidth;
      const left = Math.round(section.scrollLeft);
      if (scroll <= client + 1 && left === 0) {
        setReport((current) => (current ? null : current));
        return;
      }
      const offenders = [];
      for (const element of section.querySelectorAll("*")) {
        if (element.scrollWidth > client + 1) {
          const classes = typeof element.className === "string" ? element.className.split(" ").filter(Boolean).slice(0, 3).join(".") : "";
          offenders.push(`${element.tagName.toLowerCase()}${classes ? `.${classes}` : ""} sw=${element.scrollWidth}`);
          if (offenders.length >= 3) break;
        }
      }
      setReport({ client, scroll, left, offenders });
    }, 800);
    return () => window.clearInterval(timer);
  }, [scrollerRef]);

  if (!import.meta.env.DEV || !report) return null;
  return (
    <div
      style={{
        position: "fixed", left: 8, bottom: 8, zIndex: 9999, maxWidth: 460,
        padding: "6px 10px", borderRadius: 8, background: "#b91c1c", color: "#fff",
        font: "11px/1.5 ui-monospace, monospace", pointerEvents: "none",
      }}
    >
      H-OVERFLOW section={report.client} scrollWidth={report.scroll} scrollLeft={report.left}
      {report.offenders.length ? ` — ${report.offenders.join(" | ")}` : " — no single offender (ancestors?)"}
    </div>
  );
}
