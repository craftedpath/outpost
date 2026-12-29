import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowDown, ArrowUp, ArrowsInSimple, ArrowsOutSimple, Check, Copy, MagnifyingGlass } from "@phosphor-icons/react";
import { LIGHTBOX_ZOOM_MS, flipTransform, rectOnScreen } from "./imageLightbox.js";
import { INLINE_TABLE_ROWS, filterRows, isBigTable, isNumericColumn, nextSort, sortRows, tableCsv, tableData } from "./messageTable.js";

/** Height of the full-screen bar; the table body starts under it. */
const BAR_HEIGHT = 88;

function prefersReducedMotion() {
  return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

function viewerRect() {
  return { left: 0, top: BAR_HEIGHT, width: window.innerWidth, height: window.innerHeight - BAR_HEIGHT };
}

function sourceRect(element) {
  if (!element?.isConnected) return null;
  const box = element.getBoundingClientRect();
  return rectOnScreen(box, { width: window.innerWidth, height: window.innerHeight }) ? box : null;
}

/** Tracks whether a scroller has more content to the left or right, for the edge fades. */
function useHorizontalOverflow() {
  const ref = useRef(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const update = useCallback(() => {
    const element = ref.current;
    if (!element) return;
    const max = element.scrollWidth - element.clientWidth;
    const left = element.scrollLeft > 1;
    const right = element.scrollLeft < max - 1;
    setEdges((current) => (current.left === left && current.right === right ? current : { left, right }));
  }, []);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    if (element.firstElementChild) observer.observe(element.firstElementChild);
    element.addEventListener("scroll", update, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener("scroll", update);
    };
  }, [update]);
  return [ref, edges];
}

/**
 * A reply table in full screen, built like the other full-screen views: the
 * image lightbox's top bar (title and size, actions, a divider, then the way
 * out) and the canvas pane's Exit full screen icon. It zooms out of its spot in
 * the reply and back into it on exit, as images and proof videos do, and
 * scrolls both ways with the header and first column pinned. Find, sort by
 * column and Copy as CSV work on the table's plain text.
 */
function TableViewer({ columns, rows, source, onClose }) {
  const reduced = prefersReducedMotion();
  const [phase, setPhase] = useState("from");
  const [from] = useState(() => (reduced ? null : sourceRect(source)));
  const [closeTo, setCloseTo] = useState(null);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState({ index: -1, direction: "" });
  const [copied, setCopied] = useState(false);
  const exitButton = useRef(null);
  const closeTimer = useRef(0);
  const opener = useRef(document.activeElement);
  const [scrollRef, edges] = useHorizontalOverflow();
  const numeric = useMemo(() => columns.map((_, index) => isNumericColumn(rows, index)), [columns, rows]);
  const shown = useMemo(() => sortRows(filterRows(rows, query), sort, numeric[sort.index]), [rows, query, sort, numeric]);

  useLayoutEffect(() => {
    exitButton.current?.focus({ preventScroll: true });
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setPhase("open"));
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, []);

  useEffect(() => () => window.clearTimeout(closeTimer.current), []);

  const close = useCallback(() => {
    if (phase === "closing") return;
    setCloseTo(reduced ? null : sourceRect(source));
    setPhase("closing");
    closeTimer.current = window.setTimeout(() => {
      onClose();
      opener.current?.focus?.({ preventScroll: true });
    }, reduced ? 120 : LIGHTBOX_ZOOM_MS);
  }, [phase, reduced, source, onClose]);

  useEffect(() => {
    function onKey(event) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [close]);

  useEffect(() => {
    if (!copied) return undefined;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const closing = phase === "closing";
  let transform = "none";
  if (phase === "from" && from) transform = flipTransform(from, viewerRect());
  if (closing && closeTo) transform = flipTransform(closeTo, viewerRect());
  const faded = (phase === "from" && !from) || (closing && !closeTo);
  const classes = ["table-viewer", phase === "open" ? "is-shown" : "", closing ? "is-closing" : ""].filter(Boolean).join(" ");
  const rowWord = rows.length === 1 ? "row" : "rows";
  const columnWord = columns.length === 1 ? "column" : "columns";
  const size = query
    ? `${shown.length} of ${rows.length} ${rowWord} · ${columns.length} ${columnWord}`
    : `${rows.length} ${rowWord} · ${columns.length} ${columnWord}`;

  return createPortal(
    <div className={classes} role="dialog" aria-modal="true" aria-label="Table">
      <header className="image-lightbox__bar table-viewer__bar">
        <span className="table-viewer__title">
          <h2>Table</h2>
          <small>{size}</small>
        </span>
        <span className="image-lightbox__actions">
          <label className="table-viewer__find">
            <MagnifyingGlass size={14} aria-hidden="true" />
            <input type="search" aria-label="Find in table" placeholder="Find" value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
          <button
            type="button"
            className="image-lightbox__icon"
            aria-label={copied ? "Copied" : "Copy as CSV"}
            title="Copy as CSV"
            onClick={() => navigator.clipboard?.writeText(tableCsv(columns, shown)).then(() => setCopied(true), () => {})}
          >
            {copied ? <Check size={16} /> : <Copy size={16} />}
          </button>
          <span className="image-lightbox__divider" aria-hidden="true" />
          <button ref={exitButton} type="button" className="image-lightbox__icon" aria-label="Exit full screen" title="Exit full screen" onClick={close}>
            <ArrowsInSimple size={16} />
          </button>
        </span>
      </header>
      <div className={`table-viewer__body${faded ? " is-faded" : ""}${phase === "from" ? " is-instant" : ""}`} style={{ transform }}>
        <div ref={scrollRef} className={`table-viewer__scroll${edges.left ? " has-left" : ""}`}>
          <div className="message__markdown table-viewer__table">
            <table>
              <thead>
                <tr>
                  {columns.map((column, index) => {
                    const active = sort.index === index;
                    return (
                      <th key={index} className={numeric[index] ? "is-numeric" : undefined} aria-sort={active ? (sort.direction === "asc" ? "ascending" : "descending") : "none"}>
                        <button type="button" onClick={() => setSort((current) => nextSort(current, index, numeric[index]))}>
                          {column}
                          {active ? (sort.direction === "asc" ? <ArrowUp size={12} weight="bold" /> : <ArrowDown size={12} weight="bold" />) : null}
                        </button>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {shown.map((row, rowIndex) => (
                  <tr key={rowIndex}>
                    {row.map((cell, index) => <td key={index} className={numeric[index] ? "is-numeric" : undefined}>{cell}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        {!shown.length ? (
          <div className="table-viewer__empty" role="status">
            <MagnifyingGlass size={20} aria-hidden="true" />
            <strong>{`No rows match "${query.trim()}"`}</strong>
            <span>Find looks in every column. Try another word.</span>
            <button type="button" onClick={() => setQuery("")}>Clear search</button>
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

/**
 * A markdown table in a reply. Every table sits in a quiet card at the reply's
 * full width and scrolls sideways with the first column pinned, with an edge
 * fade on whichever side has more. A big one (past 8 rows or 5 columns) shows
 * 10 rows until Show all and has Full screen in the line under it.
 * Chosen at /__qa/table-expand (option A).
 */
export function MessageTable({ node, children, ...props }) {
  const [all, setAll] = useState(false);
  const [viewer, setViewer] = useState(false);
  const frame = useRef(null);
  const [scrollRef, edges] = useHorizontalOverflow();
  const data = useMemo(() => tableData(node), [node]);
  const big = isBigTable({ rows: data.rows.length, columns: data.columns.length });
  const clipped = big && !all && data.rows.length > INLINE_TABLE_ROWS;
  const classes = ["message-table", big ? "is-big" : "is-small", clipped ? "is-clipped" : ""].filter(Boolean).join(" ");
  const edgeClasses = ["message-table__edges", edges.left ? "has-left" : "", edges.right ? "has-right" : ""].filter(Boolean).join(" ");
  return (
    <div ref={frame} className={classes}>
      <div className={edgeClasses}>
        <div ref={scrollRef} className="message-table__scroll" tabIndex={edges.left || edges.right ? 0 : undefined} aria-label={edges.left || edges.right ? "Table, scrolls sideways" : undefined}>
          <div className="message__table-wrap">
            <table {...props}>{children}</table>
          </div>
        </div>
      </div>
      {big ? (
        <div className="message-table__footer">
          <span>{clipped ? `Showing ${INLINE_TABLE_ROWS} of ${data.rows.length} rows` : `${data.rows.length} rows · ${data.columns.length} columns`}</span>
          <span className="message-table__actions">
            {clipped ? <button type="button" onClick={() => setAll(true)}>Show all</button> : null}
            <button type="button" onClick={() => setViewer(true)}><ArrowsOutSimple size={14} />Full screen</button>
          </span>
        </div>
      ) : null}
      {viewer ? <TableViewer columns={data.columns} rows={data.rows} source={frame.current} onClose={() => setViewer(false)} /> : null}
    </div>
  );
}
