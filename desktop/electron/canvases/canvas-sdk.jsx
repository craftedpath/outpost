import React, { Children, createContext, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Area,
  AreaChart as RechartsAreaChart,
  Bar,
  BarChart as RechartsBarChart,
  CartesianGrid,
  Cell,
  ComposedChart as RechartsComposedChart,
  LabelList,
  Line,
  LineChart as RechartsLineChart,
  Pie,
  PieChart as RechartsPieChart,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart as RechartsScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from "recharts";
import { changeRatio, comparePeriods, groupRows, metricSpec, summarize } from "./canvas-data.mjs";
import { BOARD_CSS, Board } from "./canvas-board.jsx";

export { Board, changeRatio, comparePeriods, groupRows, summarize };

const boot = globalThis.__ORBIT_CANVAS_BOOT__ || { canvasId: "", state: {}, theme: {} };
// Published snapshots have no chat to send to, so controls that hand work to the agent are hidden there.
const canSendToAgent = !boot.public;
const stateListeners = new Map();
const SEMANTIC_TONES = new Set(["neutral", "info", "success", "warning", "danger"]);
const CATEGORY_COLORS = ["gray", "purple", "green", "yellow", "cyan", "pink", "blue", "orange", "red"];
const seriesTones = ["info", "success", "warning", "purple", "cyan", "orange", "pink", "blue", "danger", "yellow", "green", "gray"];

export const canvasSpacing = { "0.5": 2, 1: 4, 1.5: 6, 2: 8, 2.5: 10, 3: 12, 4: 16, 5: 20, 6: 24, 8: 32, 10: 40 };
export const canvasRadius = { none: 0, xs: 2, sm: 4, md: 6, lg: 8, control: 8, surface: 11, xl: 12, full: 9999 };

function post(message) {
  if (boot.public) {
    if (message?.type === "orbit:canvas-state") return;
    if (message?.type === "orbit:canvas-action" && message.action?.type !== "open-url") return;
  }
  globalThis.parent?.postMessage({ canvasId: boot.canvasId, ...message }, "*");
}

function classNames(...values) {
  return values.filter(Boolean).join(" ");
}

function toneClass(tone, index = 0) {
  const name = String(tone || "").trim();
  if (SEMANTIC_TONES.has(name) || CATEGORY_COLORS.includes(name)) return `outpost-tone-${name}`;
  return `outpost-series-${index % seriesTones.length}`;
}

export function mergeStyle(base, override) {
  return { ...(base || {}), ...(override || {}) };
}

function emitValue(onChange, onValueChange, value) {
  onChange?.(value);
  onValueChange?.(value);
}

function flexAlign(value) {
  return { start: "flex-start", end: "flex-end" }[value] || value || "stretch";
}

function flexJustify(value) {
  return { start: "flex-start", end: "flex-end", "flex-start": "flex-start" }[value] || value || "flex-start";
}

function safeHref(value) {
  const href = String(value || "").trim();
  return /^https:\/\//i.test(href) ? href : "";
}

const OUTPOST_DARK = {
  bg: { editor: "#0c0c0c", elevated: "#313131" },
  text: { primary: "#f0f0f0", secondary: "#cecece", tertiary: "#adadad", quaternary: "#888888", link: "#86aef6", onAccent: "#19130a" },
  stroke: { primary: "rgba(240,240,240,0.18)", secondary: "rgba(240,240,240,0.18)", tertiary: "rgba(240,240,240,0.18)", focused: "#f0f0f0" },
  fill: { primary: "rgba(240,240,240,0.12)", secondary: "rgba(240,240,240,0.08)", tertiary: "rgba(240,240,240,0.04)", quaternary: "rgba(240,240,240,0.04)" },
  accent: { primary: "#86aef6", control: "#86aef6", controlHover: "#9bbcf8" },
  diff: { insertedLine: "#55c7a233", removedLine: "#ef725f33", stripAdded: "#55c7a28f", stripRemoved: "#ef725f8f" },
  category: { gray: "#adadad", purple: "#9386F2", green: "#55c7a2", yellow: "#f2a337", cyan: "#81A1C1", pink: "#B48EAD", blue: "#86aef6", orange: "#f2a337", red: "#ef725f" },
};

const THEME_VARS = {
  "--canvas-bg": (tokens) => tokens.bg.editor,
  "--canvas-raised": (tokens) => tokens.bg.elevated,
  "--canvas-ink": (tokens) => tokens.text.primary,
  "--canvas-soft": (tokens) => tokens.text.secondary,
  "--canvas-muted": (tokens) => tokens.text.tertiary,
  "--canvas-faint": (tokens) => tokens.text.quaternary,
  "--canvas-line": (tokens) => tokens.stroke.tertiary,
  "--canvas-line-strong": (tokens) => tokens.stroke.secondary,
  "--canvas-fill": (tokens) => tokens.fill.secondary,
  "--canvas-fill-soft": (tokens) => tokens.fill.tertiary,
  "--canvas-fill-faint": (tokens) => tokens.fill.quaternary,
  "--canvas-accent": (tokens) => tokens.accent.primary,
  "--canvas-accent-hover": (tokens) => tokens.accent.controlHover,
  "--canvas-on-accent": (tokens) => tokens.text.onAccent,
  "--canvas-link": (tokens) => tokens.text.link,
};

const OUTPOST_LIGHT = {
  bg: { editor: "#ffffff", elevated: "#f1f1f1" },
  text: { primary: "#161616", secondary: "#3b3b3b", tertiary: "#696969", quaternary: "#8e8e8e", link: "#2f63c9", onAccent: "#ffffff" },
  stroke: { primary: "rgba(22,22,22,0.14)", secondary: "rgba(22,22,22,0.14)", tertiary: "rgba(22,22,22,0.12)", focused: "#161616" },
  fill: { primary: "rgba(22,22,22,0.10)", secondary: "rgba(22,22,22,0.06)", tertiary: "rgba(22,22,22,0.035)", quaternary: "rgba(22,22,22,0.035)" },
  accent: { primary: "#2f63c9", control: "#2f63c9", controlHover: "#2754ad" },
  diff: { insertedLine: "#1f9a7326", removedLine: "#d24a3626", stripAdded: "#1f9a738f", stripRemoved: "#d24a368f" },
  category: { gray: "#696969", purple: "#6a5ad6", green: "#1f9a73", yellow: "#b8730c", cyan: "#4f7aa0", pink: "#9a5f8f", blue: "#2f63c9", orange: "#c9700e", red: "#d24a36" },
};

const THEME_KIND = boot.theme?.kind === "light" ? "light" : "dark";
const ACTIVE_TOKENS = THEME_KIND === "light" ? OUTPOST_LIGHT : OUTPOST_DARK;

function buildHostTheme(raw = {}) {
  const tokens = raw.kind === "light" ? OUTPOST_LIGHT : OUTPOST_DARK;
  return {
    kind: raw.kind === "light" ? "light" : "dark",
    tokens,
    palette: { ...tokens.category, accent: tokens.accent.primary },
    ...tokens,
    background: tokens.bg.editor,
    raised: tokens.bg.elevated,
    mutedText: tokens.text.tertiary,
  };
}

/** An inline canvas sits in a chat reply, so it lets the chat surface show through instead of painting the pane color. */
const INLINE = Boolean(boot.inline);
/** The host pane's surface color, sent by the frame. Only plain CSS colors are accepted. */
const PANE_BACKGROUND = /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%/]+\)|color\(srgb[\d\s.,%/]+\))$/i.test(String(boot.theme?.background || "").trim()) ? String(boot.theme.background).trim() : "";

function applyCanvasTheme(tokens = ACTIVE_TOKENS) {
  const root = document.documentElement;
  root.dataset.canvasTheme = THEME_KIND;
  if (INLINE) root.dataset.canvasInline = "";
  root.style.colorScheme = THEME_KIND;
  for (const [name, value] of Object.entries(THEME_VARS)) root.style.setProperty(name, value(tokens));
  // A pane canvas paints the host pane's own surface, so it never shows as a darker slab inside a lighter pane.
  if (!INLINE && PANE_BACKGROUND) root.style.setProperty("--canvas-bg", PANE_BACKGROUND);
}

export const canvasTokens = ACTIVE_TOKENS;

export function useCanvasState(key, initialValue) {
  const stateKey = String(key || "").trim();
  const [value, setValue] = useState(() => Object.prototype.hasOwnProperty.call(boot.state || {}, stateKey) ? boot.state[stateKey] : initialValue);
  useEffect(() => {
    if (!stateKey) return undefined;
    const listeners = stateListeners.get(stateKey) || new Set();
    listeners.add(setValue);
    stateListeners.set(stateKey, listeners);
    return () => listeners.delete(setValue);
  }, [stateKey]);
  const update = (next) => {
    if (!stateKey) {
      setValue((current) => typeof next === "function" ? next(current) : next);
      return;
    }
    const current = Object.prototype.hasOwnProperty.call(boot.state || {}, stateKey) ? boot.state[stateKey] : value;
    const resolved = typeof next === "function" ? next(current) : next;
    boot.state = { ...(boot.state || {}), [stateKey]: resolved };
    (stateListeners.get(stateKey) || []).forEach((listener) => listener(resolved));
    post({ type: "orbit:canvas-state", key: stateKey, value: resolved });
  };
  return [value, update];
}

export function useCanvasAction() {
  return (action) => {
    const type = String(action?.type || "").trim();
    if (type === "newChat" || type === "newComposerChat") post({ type: "orbit:canvas-action", action: { ...action, type: "new-chat", prompt: action.prompt || action.userPrompt } });
    else if (type === "openUrl") post({ type: "orbit:canvas-action", action: { ...action, type: "open-url", href: action.href || action.url } });
    else if (type === "openFile") post({ type: "orbit:canvas-action", action: { ...action, type: "open-file" } });
    else if (type === "send") {
      // Sending starts an agent run, so it must come from a real click, never from render or an effect.
      if (globalThis.navigator?.userActivation && !globalThis.navigator.userActivation.isActive) return false;
      post({ type: "orbit:canvas-action", action: { type: "send", prompt: String(action.prompt || "").slice(0, 8000) } });
    }
    else post({ type: "orbit:canvas-action", action });
    return true;
  };
}

/**
 * Rows passed to present_canvas in `datasets`. Outpost bakes them into the
 * canvas, so numbers are never copied into the source by hand.
 */
export function useDataset(name) {
  const all = globalThis.__ORBIT_CANVAS_DATASETS__ || {};
  const rows = all[name];
  if (!Array.isArray(rows)) {
    const available = Object.keys(all);
    throw new Error(`No dataset named "${name}". ${available.length ? `This canvas has ${available.map((item) => `"${item}"`).join(", ")}.` : "This canvas has no datasets."} Pass it in present_canvas datasets.`);
  }
  return rows;
}

export function useHostTheme() {
  return buildHostTheme(boot.theme);
}

/**
 * Catches render errors in the canvas. Without it, a throw on first render
 * unmounts the tree before the runtime's effect can report anything.
 */
class CanvasErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { message: "" };
  }

  static getDerivedStateFromError(error) {
    return { message: error?.message || String(error || "The canvas could not render.") };
  }

  componentDidCatch(error) {
    post({ type: "orbit:canvas-error", message: error?.message || String(error || "The canvas could not render.") });
  }

  render() {
    if (this.state.message) return <div className="outpost-canvas-crash" role="alert">{`This canvas could not render: ${this.state.message}`}</div>;
    return this.props.children;
  }
}

export function __OutpostCanvasRuntime({ children }) {
  useEffect(() => {
    applyCanvasTheme(ACTIVE_TOKENS);
    // The document is never shorter than its frame, so an inline canvas measures its content instead and the reply shrinks to fit.
    const measured = INLINE ? document.getElementById("root") || document.documentElement : document.documentElement;
    const reportSize = () => post({ type: "orbit:canvas-resize", height: Math.ceil(INLINE ? measured.getBoundingClientRect().height : measured.scrollHeight) });
    const observer = new ResizeObserver(reportSize);
    observer.observe(measured);
    reportSize();
    const onError = (event) => post({ type: "orbit:canvas-error", message: event.message || "The canvas could not render." });
    const onRejection = (event) => post({ type: "orbit:canvas-error", message: event.reason?.message || String(event.reason || "The canvas could not render.") });
    globalThis.addEventListener("error", onError);
    globalThis.addEventListener("unhandledrejection", onRejection);
    post({ type: "orbit:canvas-ready" });
    return () => {
      observer.disconnect();
      globalThis.removeEventListener("error", onError);
      globalThis.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
  return <div className="outpost-canvas-root"><CanvasErrorBoundary>{children}</CanvasErrorBoundary></div>;
}

export function Stack({ gap = 16, align = "stretch", children, className = "", style }) {
  return <div className={classNames("outpost-stack", className)} style={mergeStyle({ gap, alignItems: flexAlign(align) }, style)}>{children}</div>;
}
export function Row({ gap = 8, align = "center", justify = "start", wrap = false, children, className = "", style }) {
  return <div className={classNames("outpost-row", className)} style={mergeStyle({ gap, alignItems: flexAlign(align), justifyContent: flexJustify(justify), flexWrap: wrap ? "wrap" : "nowrap" }, style)}>{children}</div>;
}
/**
 * `minColumnWidth` keeps up to `columns` columns but drops to fewer when a
 * column would be narrower than that width, so KPI tiles never get crushed in
 * the side pane.
 */
export function Grid({ columns = 2, gap = 12, align = "stretch", minColumnWidth, children, className = "", style }) {
  const count = Math.max(1, Math.min(6, Number(columns) || 2));
  const template = typeof columns === "string"
    ? columns
    : Number(minColumnWidth) > 0
      ? `repeat(auto-fill, minmax(max(${Number(minColumnWidth)}px, calc((100% - ${gap * (count - 1)}px) / ${count})), 1fr))`
      : `repeat(${count}, minmax(0, 1fr))`;
  return <div className={classNames("outpost-grid", className)} style={mergeStyle({ gridTemplateColumns: template, gap, alignItems: flexAlign(align) }, style)}>{children}</div>;
}
export function Spacer({ size = 12, style }) { return <div aria-hidden="true" style={mergeStyle({ height: size }, style)} />; }
export function Divider({ style }) { return <hr className="outpost-divider" style={style} />; }
export function H1({ children, style }) { return <h1 style={style}>{children}</h1>; }
export function H2({ children, style }) { return <h2 style={style}>{children}</h2>; }
export function H3({ children, style }) { return <h3 style={style}>{children}</h3>; }
export function Code({ children, style }) { return <code style={style}>{children}</code>; }

export function Link({ children, href, onPress, onClick, style }) {
  const dispatch = useCanvasAction();
  const safe = safeHref(href);
  const activate = (event) => {
    event?.preventDefault?.();
    if (safe) dispatch({ type: "open-url", href: safe });
    onPress?.();
    onClick?.();
  };
  return (
    <a
      className="outpost-link"
      href={safe || undefined}
      role={safe || onPress || onClick ? "link" : undefined}
      tabIndex={0}
      style={style}
      onClick={activate}
      onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); activate(event); } }}
    >
      {children}
    </a>
  );
}

function renderInline(text, keyPrefix = "i") {
  const source = String(text ?? "");
  const parts = [];
  const pattern = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*]+\*)|(\[[^\]]+\]\([^)]+\))/g;
  let last = 0;
  let match;
  let index = 0;
  while ((match = pattern.exec(source))) {
    if (match.index > last) parts.push(source.slice(last, match.index));
    const token = match[0];
    if (token.startsWith("`")) parts.push(<code key={`${keyPrefix}-${index++}`}>{token.slice(1, -1)}</code>);
    else if (token.startsWith("**")) parts.push(<strong key={`${keyPrefix}-${index++}`}>{token.slice(2, -2)}</strong>);
    else if (token.startsWith("*")) parts.push(<em key={`${keyPrefix}-${index++}`}>{token.slice(1, -1)}</em>);
    else {
      const link = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      parts.push(<Link key={`${keyPrefix}-${index++}`} href={link?.[2]}>{link?.[1]}</Link>);
    }
    last = match.index + token.length;
  }
  if (last < source.length) parts.push(source.slice(last));
  return parts;
}

export function Text({
  children,
  tone = "primary",
  size = "body",
  weight = "normal",
  italic = false,
  truncate = false,
  as,
  muted = false,
  small = false,
  style,
}) {
  const Tag = as || "p";
  const resolvedTone = muted ? "tertiary" : tone;
  const resolvedSize = small ? "small" : size;
  const content = typeof children === "string" ? renderInline(children) : children;
  return (
    <Tag
      className={classNames(
        "outpost-text",
        `is-${resolvedTone}`,
        resolvedSize === "small" && "outpost-small",
        italic && "is-italic",
        truncate && "is-truncate",
        truncate === "start" && "is-truncate-start",
      )}
      style={mergeStyle({ fontWeight: ({ normal: 400, medium: 500, semibold: 650, bold: 700 })[weight] || 400 }, style)}
    >
      {content}
    </Tag>
  );
}

export function Markdown({ children, style }) {
  const blocks = useMemo(() => parseMarkdown(String(children ?? "")), [children]);
  return <div className="outpost-markdown" style={style}>{blocks}</div>;
}

function parseMarkdown(source) {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const blocks = [];
  let index = 0;
  let key = 0;
  const take = (test) => {
    const collected = [];
    while (index < lines.length && test(lines[index])) collected.push(lines[index++]);
    return collected;
  };
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) { index += 1; continue; }
    if (/^```/.test(line)) {
      index += 1;
      const body = take((item) => !/^```/.test(item));
      if (index < lines.length) index += 1;
      blocks.push(<pre key={key++} className="outpost-markdown-code"><code>{body.join("\n")}</code></pre>);
      continue;
    }
    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      const Tag = heading[1].length === 1 ? H1 : heading[1].length === 2 ? H2 : H3;
      blocks.push(<Tag key={key++}>{renderInline(heading[2], `h${key}`)}</Tag>);
      index += 1;
      continue;
    }
    if (/^[-*]{3,}$/.test(line.trim())) {
      blocks.push(<Divider key={key++} />);
      index += 1;
      continue;
    }
    if (/^>\s?/.test(line)) {
      const quote = take((item) => /^>\s?/.test(item)).map((item) => item.replace(/^>\s?/, "")).join("\n");
      blocks.push(<Callout key={key++} tone="neutral">{renderInline(quote, `q${key}`)}</Callout>);
      continue;
    }
    if (/^\|/.test(line) && lines[index + 1]?.includes("|")) {
      const rows = take((item) => /^\|/.test(item)).map((item) => item.replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim()));
      const body = rows[1]?.every((cell) => /^:?-+:?$/.test(cell)) ? rows.slice(2) : rows.slice(1);
      blocks.push(<Table key={key++} headers={rows[0]} rows={body} framed={false} sortable={false} />);
      continue;
    }
    if (/^[-*]\s+/.test(line) || /^\d+\.\s+/.test(line)) {
      const ordered = /^\d+\.\s+/.test(line);
      const items = take((item) => ordered ? /^\d+\.\s+/.test(item) : /^[-*]\s+/.test(item));
      const Tag = ordered ? "ol" : "ul";
      blocks.push(<Tag key={key++} className="outpost-markdown-list">{items.map((item, itemIndex) => <li key={itemIndex}>{renderInline(item.replace(/^([-*]|\d+\.)\s+/, ""), `l${key}-${itemIndex}`)}</li>)}</Tag>);
      continue;
    }
    const paragraph = take((item) => item.trim() && !/^(#{1,3}\s|```|[-*] |>\s|\d+\.\s|\|)/.test(item));
    blocks.push(<Text key={key++}>{paragraph.join(" ")}</Text>);
  }
  return blocks;
}

const CardContext = createContext({ collapsible: false, open: true, toggle() {} });

export function Card({ children, variant = "default", collapsible = false, defaultOpen = true, open: openProp, onOpenChange, style, className = "" }) {
  const [uncontrolled, setUncontrolled] = useState(defaultOpen);
  const open = openProp ?? uncontrolled;
  const toggle = () => {
    const next = !open;
    if (openProp === undefined) setUncontrolled(next);
    onOpenChange?.(next);
  };
  return (
    <CardContext.Provider value={{ collapsible, open, toggle }}>
      <section className={classNames("outpost-card", variant === "borderless" && "is-borderless", className)} style={style}>{children}</section>
    </CardContext.Provider>
  );
}

function CanvasChevron({ expanded }) {
  return (
    <svg className="outpost-chevron" width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true" style={{ transform: expanded ? undefined : "rotate(-90deg)" }}>
      <path d="M3 4.5 6 7.5 9 4.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function CardHeader({ children, trailing, style }) {
  const card = useContext(CardContext);
  const body = (
    <>
      <span className="outpost-card-title">{card.collapsible ? <><CanvasChevron expanded={card.open} />{children}</> : children}</span>
      {trailing ? <span className="outpost-card-trailing">{trailing}</span> : null}
    </>
  );
  if (card.collapsible) {
    return (
      <button type="button" className="outpost-card-header is-toggle" aria-expanded={card.open} onClick={card.toggle} style={style}>
        {body}
      </button>
    );
  }
  return <header className="outpost-card-header" style={style}>{body}</header>;
}

export function CardBody({ children, style }) {
  const card = useContext(CardContext);
  if (card.collapsible && !card.open) return null;
  return <div className="outpost-card-body" style={style}>{children}</div>;
}

const REDUCED_MOTION = Boolean(globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
const MOTION = !REDUCED_MOTION;

function formatSpec(format) {
  if (!format) return { type: "number" };
  return typeof format === "string" ? { type: format } : { type: "number", ...format };
}

function formatDuration(seconds) {
  const total = Math.round(Math.abs(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  if (hours) return `${hours}h ${String(minutes).padStart(2, "0")}m`;
  if (minutes) return `${minutes}m ${String(rest).padStart(2, "0")}s`;
  return `${rest}s`;
}

/**
 * Formats a raw number for display. Percent takes a ratio (0.12 is 12%).
 * Pass `signed: true` to prefix positive values with a plus sign.
 */
export function formatValue(value, format = "number") {
  if (value === null || value === undefined || value === "") return "";
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number)) return String(value);
  const spec = formatSpec(format);
  const abs = Math.abs(number);
  let text;
  if (spec.type === "currency") {
    const decimals = spec.decimals ?? (spec.compact && abs >= 10000 ? 1 : abs >= 1000 || Number.isInteger(number) ? 0 : 2);
    text = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: spec.currency || "USD",
      notation: spec.compact && abs >= 10000 ? "compact" : "standard",
      minimumFractionDigits: spec.compact && abs >= 10000 ? 0 : decimals,
      maximumFractionDigits: decimals,
    }).format(abs);
  } else if (spec.type === "percent") {
    const decimals = spec.decimals ?? (abs < 0.1 ? 1 : 0);
    text = new Intl.NumberFormat("en-US", { style: "percent", minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(abs);
  } else if (spec.type === "points") {
    text = `${(abs * 100).toFixed(spec.decimals ?? 1)} pts`;
  } else if (spec.type === "compact") {
    text = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: spec.decimals ?? 1 }).format(abs);
  } else if (spec.type === "duration") {
    text = formatDuration(abs);
  } else if (spec.type === "multiplier") {
    text = `${abs.toFixed(spec.decimals ?? 1)}x`;
  } else {
    text = new Intl.NumberFormat("en-US", { minimumFractionDigits: spec.decimals ?? 0, maximumFractionDigits: spec.decimals ?? (abs >= 100 ? 0 : 2) }).format(abs);
  }
  const sign = number < 0 ? "-" : spec.signed && number > 0 ? "+" : "";
  return `${sign}${spec.prefix || ""}${text}${spec.suffix || ""}`;
}

function changeTone(change, goodDirection = "up") {
  if (!Number.isFinite(change) || Math.abs(change) < 0.0005 || goodDirection === "neutral") return "neutral";
  const improved = goodDirection === "down" ? change < 0 : change > 0;
  return improved ? "success" : "danger";
}

function DeltaArrow({ direction }) {
  if (!direction) return null;
  return (
    <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true">
      <path d={direction > 0 ? "M4 1 7.5 6.5H.5Z" : "M4 7 .5 1.5h7Z"} fill="currentColor" />
    </svg>
  );
}

/** A signed change with an arrow, colored by whether the move is good. */
/**
 * Compares a current and prior value. Rate metrics (percent format) move in
 * points; everything else moves by its own unit. A zero prior is "new".
 */
function measureChange(current, previous, format) {
  if (!Number.isFinite(current) || !Number.isFinite(previous)) return null;
  const rate = formatSpec(format).type === "percent";
  const absolute = current - previous;
  if (previous === 0) return { isNew: absolute !== 0, absolute, relative: 0, toneValue: rate ? absolute : 0, rate };
  const relative = absolute / Math.abs(previous);
  return { isNew: false, absolute, relative, toneValue: rate ? absolute : relative, rate };
}

function changeLabel(change, format, show) {
  const spec = formatSpec(format);
  const absoluteSpec = change.rate ? { type: "points", decimals: spec.decimals ?? 1 } : { ...spec, signed: false };
  const absolute = formatValue(Math.abs(change.absolute), absoluteSpec);
  const percent = formatValue(Math.abs(change.relative), show ? { type: "percent", decimals: 1 } : "percent");
  if (show === "absolute") return absolute;
  if (show === "both") return `${absolute} (${percent})`;
  return change.rate && show !== "percent" ? absolute : percent;
}

/** Renders a measured change with an arrow, or "New" when there is no prior value. */
function ChangeValue({ change, format, show, goodDirection = "up", label, style }) {
  if (!change) return null;
  if (change.isNew) {
    return <span className={classNames("outpost-delta", toneClass("neutral"))} style={style}><span>New</span>{label ? <small>{label}</small> : null}</span>;
  }
  const tone = changeTone(change.toneValue, goodDirection);
  const flat = change.absolute === 0 || Math.abs(change.toneValue) < 0.0005;
  return (
    <span className={classNames("outpost-delta", toneClass(tone))} style={style}>
      <DeltaArrow direction={flat ? 0 : Math.sign(change.absolute)} />
      <span>{changeLabel(change, format, show)}</span>
      {label ? <small>{label}</small> : null}
    </span>
  );
}

export function Delta({ value, current, previous, format, show, goodDirection = "up", label, style }) {
  if (show && Number.isFinite(current) && Number.isFinite(previous)) {
    return <ChangeValue change={measureChange(current, previous, format)} format={format} show={show} goodDirection={goodDirection} label={label} style={style} />;
  }
  const relative = !format || formatSpec(format).type === "percent";
  const change = Number.isFinite(value)
    ? value
    : Number.isFinite(current) && Number.isFinite(previous)
      ? relative ? (previous === 0 ? 0 : (current - previous) / Math.abs(previous)) : current - previous
      : NaN;
  if (!Number.isFinite(change)) return null;
  const tone = changeTone(change, goodDirection);
  const spec = { ...formatSpec(format || "percent") };
  return (
    <span className={classNames("outpost-delta", toneClass(tone))} style={style}>
      <DeltaArrow direction={Math.abs(change) < 0.0005 ? 0 : Math.sign(change)} />
      <span>{formatValue(Math.abs(change), spec)}</span>
      {label ? <small>{label}</small> : null}
    </span>
  );
}

/** Lightweight inline trend line. Sits beside a Stat or inside a Table cell. */
export function Sparkline({ data = [], tone, height = 24, width, fill = true, style }) {
  const points = data.map(Number).filter(Number.isFinite);
  if (points.length < 2) return null;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const coords = points.map((point, index) => [index / (points.length - 1) * 100, 2 + (1 - (point - min) / span) * (height - 4)]);
  const line = coords.map(([x, y], index) => `${index ? "L" : "M"}${x.toFixed(2)} ${y.toFixed(2)}`).join(" ");
  const color = toneHex(tone, 0);
  return (
    <svg className="outpost-sparkline" viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" style={mergeStyle({ height, width: width || "100%" }, style)} aria-hidden="true">
      {fill ? <path d={`${line} L100 ${height} L0 ${height} Z`} fill={color} opacity={0.14} /> : null}
      <path d={line} fill="none" stroke={color} strokeWidth="1.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

function useCountUp(target, enabled) {
  const [shown, setShown] = useState(enabled && MOTION ? 0 : target);
  const settled = useRef(!(enabled && MOTION));
  useEffect(() => {
    if (!enabled || !MOTION || settled.current) {
      setShown(target);
      return undefined;
    }
    let frame = 0;
    const started = performance.now();
    const step = (now) => {
      const progress = Math.min(1, (now - started) / 700);
      const eased = 1 - (1 - progress) ** 3;
      setShown(target * eased);
      if (progress < 1) frame = requestAnimationFrame(step);
      else settled.current = true;
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target, enabled]);
  return shown;
}

const highlightListeners = new Set();
let highlightedKey = null;

/** Shared hover key. Tables, bar lists, and charts that contain the key highlight it together. */
export function useCanvasHighlight() {
  const [key, setKey] = useState(highlightedKey);
  useEffect(() => {
    highlightListeners.add(setKey);
    return () => highlightListeners.delete(setKey);
  }, []);
  const update = (next) => {
    highlightedKey = next ?? null;
    highlightListeners.forEach((listener) => listener(highlightedKey));
  };
  return [key, update];
}

/**
 * KPI value with a label. Pass a raw number plus `format` and `previous` to get a
 * colored delta; `goodDirection: "down"` for costs. `trend` adds a sparkline.
 */
export function Stat({ label, value, detail, tone, format, previous, goodDirection = "up", change: show, comparisonLabel, trend, variant = "plain", style }) {
  const numeric = typeof value === "number" && Number.isFinite(value);
  const animated = useCountUp(numeric ? value : 0, numeric);
  const spec = formatSpec(format);
  const display = numeric ? formatValue(animated, spec) : value;
  const change = numeric ? measureChange(value, previous, spec) : null;
  const deltaTone = change && !change.isNew ? changeTone(change.toneValue, goodDirection) : "neutral";
  return (
    <div className={classNames("outpost-stat", variant === "tile" && "is-tile", tone && toneClass(tone))} style={style}>
      <strong>{display}</strong>
      <span>{label}</span>
      {change ? (
        <span className="outpost-stat-compare">
          <ChangeValue change={change} format={spec} show={show} goodDirection={goodDirection} />
          <small>{`vs ${formatValue(previous, spec)}${comparisonLabel ? ` ${comparisonLabel}` : ""}`}</small>
        </span>
      ) : null}
      {Array.isArray(trend) && trend.length > 1 ? <Sparkline data={trend} tone={change ? deltaTone : tone} height={22} style={{ marginTop: 4 }} /> : null}
      {detail ? <small>{detail}</small> : null}
    </div>
  );
}

export function Pill({ children, active, selected, tone = "neutral", size = "md", onClick, onPress, disabled = false, style }) {
  const isActive = active ?? selected ?? false;
  const activate = onPress || onClick;
  const className = classNames("outpost-pill", toneClass(tone), isActive && "is-selected", size === "sm" && "is-sm");
  return activate
    ? <button type="button" className={className} aria-pressed={isActive} disabled={disabled} onClick={activate} style={style}>{children}</button>
    : <span className={className} style={style}>{children}</span>;
}

function CalloutToneIcon({ tone }) {
  const paths = {
    info: "M12 8h.01M11 12h1v4h1M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z",
    success: "M20 6 9 17l-5-5",
    warning: "M12 9v4M12 17h.01M10.3 4.2 1.8 19a2 2 0 0 0 1.7 3h16.9a2 2 0 0 0 1.8-3L13.7 4.2a2 2 0 0 0-3.4 0Z",
    danger: "M15 9 9 15M9 9l6 6M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z",
    neutral: "M12 8h.01M11 12h1v4h1M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z",
  };
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d={paths[tone] || paths.info} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Callout({ title, children, tone = "info", icon, style }) {
  return (
    <aside className={classNames("outpost-callout", toneClass(tone))} role="note" style={style}>
      <span className="outpost-callout-icon" aria-hidden="true">{icon || <CalloutToneIcon tone={tone} />}</span>
      <div>
        {title ? <strong>{title}</strong> : null}
        {children ? <div>{children}</div> : null}
      </div>
    </aside>
  );
}

export function Button({ children, onPress, onClick, variant = "primary", disabled = false, style }) {
  return <button type="button" className={classNames("outpost-button", `is-${variant}`)} onClick={onPress || onClick} disabled={disabled} style={style}>{children}</button>;
}

export function IconButton({ label, children, onPress, onClick, disabled = false, style }) {
  return <button type="button" className="outpost-icon-button" aria-label={label} onClick={onPress || onClick} disabled={disabled} style={style}>{children}</button>;
}

export function Swatch({ color = "orange", label, style }) {
  const theme = useHostTheme();
  const resolved = theme.category[color] || color || theme.accent.primary;
  return <span className="outpost-swatch" style={style}><span style={{ background: resolved }} aria-hidden="true" />{label}</span>;
}

export function CollapsibleSection({ title, leading, count, trailing, children, defaultOpen = false, style }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="outpost-collapsible" style={style}>
      <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <span className="outpost-collapsible-lead">
          <CanvasChevron expanded={open} />
          {leading}
          <span className="outpost-collapsible-title">{title}</span>
          {Number.isFinite(count) ? <span className="outpost-collapsible-count">{count}</span> : null}
        </span>
        {trailing ? <span className="outpost-collapsible-trailing">{trailing}</span> : null}
      </button>
      {open ? <div>{children}</div> : null}
    </section>
  );
}

export function TodoListCard({ items, todos, dimmedTodoIds, defaultExpanded = true, onTodoClick, style }) {
  const list = todos || items || [];
  const done = list.filter((item) => (item.status || (item.done ? "completed" : "pending")) === "completed").length;
  return (
    <Card collapsible defaultOpen={defaultExpanded} style={style}>
      <CardHeader>{`${done} of ${list.length} done`}</CardHeader>
      <CardBody>
        <TodoList items={items} todos={todos} dimmedTodoIds={dimmedTodoIds} onTodoClick={onTodoClick} />
      </CardBody>
    </Card>
  );
}

export function TodoList({ items = [], todos, dimmedTodoIds, onTodoClick, style }) {
  const dimmed = dimmedTodoIds instanceof Set ? dimmedTodoIds : new Set(dimmedTodoIds || []);
  const list = (todos || items).map((item) => ({
    ...item,
    id: item.id,
    content: item.content || item.label || "",
    status: item.status || (item.done ? "completed" : "pending"),
  }));
  return (
    <ul className="outpost-todos" style={style}>
      {list.map((item, index) => {
        const row = (
          <>
            <span aria-hidden="true">{item.status === "completed" ? "✓" : item.status === "cancelled" ? "×" : item.status === "in_progress" ? "•" : ""}</span>
            <span>{item.content}</span>
          </>
        );
        return (
          <li key={item.id || `${item.content}-${index}`} className={classNames(item.status === "completed" && "is-done", item.status === "cancelled" && "is-cancelled", item.id && dimmed.has(item.id) && "is-dimmed")}>
            {onTodoClick
              ? <button type="button" onClick={() => onTodoClick(item)}>{row}</button>
              : row}
          </li>
        );
      })}
    </ul>
  );
}

export function UsageBar({ segments, total, topLeftLabel, topRightLabel, label, value = 0, max = 100, detail = "", tone = "neutral", style }) {
  if (Array.isArray(segments)) {
    const ceiling = Number(total) > 0 ? Number(total) : segments.reduce((sum, item) => sum + Math.max(0, Number(item.value) || 0), 0) || 1;
    return (
      <div className="outpost-usage is-segments" style={style}>
        {(topLeftLabel || topRightLabel) ? <div><span>{topLeftLabel}</span><strong>{topRightLabel}</strong></div> : null}
        <div className="outpost-usage-track" role="img" aria-label={typeof topLeftLabel === "string" ? topLeftLabel : "Usage"}>
          {segments.map((segment, index) => (
            <span
              key={segment.id || index}
              className={toneClass(segment.color || CATEGORY_COLORS[index % CATEGORY_COLORS.length])}
              style={{ width: `${Math.max(0, Number(segment.value) || 0) / ceiling * 100}%` }}
            />
          ))}
        </div>
      </div>
    );
  }
  const percent = max > 0 ? Math.max(0, Math.min(100, (Number(value) / Number(max)) * 100)) : 0;
  return (
    <div className={classNames("outpost-usage", toneClass(tone))} style={style}>
      <div><span>{label}</span><strong>{detail || `${value} / ${max}`}</strong></div>
      <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}><span style={{ width: `${percent}%` }} /></div>
    </div>
  );
}

export function BarList({ data, items, valuePrefix = "", valueSuffix = "", format, linked = true, style }) {
  const rows = data || items || [];
  const max = Math.max(0, ...rows.map((row) => Number(row.value) || 0)) || 1;
  const [highlight, setHighlight] = useCanvasHighlight();
  const focused = linked && rows.some((row) => String(row.id ?? row.name) === highlight) ? highlight : null;
  return (
    <ul className="outpost-barlist" style={style}>
      {rows.map((row, index) => (
        <li
          key={row.name || index}
          className={classNames(toneClass(row.tone || row.color, index), focused && String(row.id ?? row.name) !== focused && "is-dimmed")}
          onMouseEnter={linked ? () => setHighlight(String(row.id ?? row.name)) : undefined}
          onMouseLeave={linked ? () => setHighlight(null) : undefined}
        >
          <div>
            <span>{row.name}</span>
            <strong>{format ? formatValue(row.value, format) : formatNumber(row.value, valuePrefix, valueSuffix)}</strong>
          </div>
          <i><b style={{ width: `${(Number(row.value) || 0) / max * 100}%` }} /></i>
        </li>
      ))}
    </ul>
  );
}

export function Tracker({ data, items, style }) {
  const blocks = data || items || [];
  return (
    <div className="outpost-tracker" role="img" aria-label="Tracker" style={style}>
      {blocks.map((block, index) => (
        <span
          key={block.id || index}
          className={toneClass(block.tone || block.color, index)}
          title={block.tooltip || block.label || ""}
        />
      ))}
    </div>
  );
}

export function TextInput({ label, value = "", onChange, onValueChange, placeholder = "", disabled = false, type = "text", style }) {
  const control = <input type={type} value={value} placeholder={placeholder} disabled={disabled} onChange={(event) => emitValue(onChange, onValueChange, event.target.value)} />;
  return label ? <label className="outpost-field" style={style}><span>{label}</span>{control}</label> : <span className="outpost-field" style={style}>{control}</span>;
}
export function TextArea({ label, value = "", onChange, onValueChange, placeholder = "", disabled = false, rows = 4, style }) {
  const control = <textarea value={value} placeholder={placeholder} disabled={disabled} rows={rows} onChange={(event) => emitValue(onChange, onValueChange, event.target.value)} />;
  return label ? <label className="outpost-field" style={style}><span>{label}</span>{control}</label> : <span className="outpost-field" style={style}>{control}</span>;
}
export function Select({ label, value = "", options = [], onChange, onValueChange, disabled = false, style }) {
  const control = (
    <select value={value} disabled={disabled} onChange={(event) => emitValue(onChange, onValueChange, event.target.value)}>
      {options.map((option) => {
        const item = typeof option === "string" ? { value: option, label: option } : option;
        return <option key={item.value} value={item.value}>{item.label}</option>;
      })}
    </select>
  );
  return label ? <label className="outpost-field" style={style}><span>{label}</span>{control}</label> : <span className="outpost-field" style={style}>{control}</span>;
}
export function Checkbox({ label, checked = false, onChange, onValueChange, disabled = false, style }) {
  return <label className="outpost-check" style={style}><input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => emitValue(onChange, onValueChange, event.target.checked)} /><span>{label}</span></label>;
}
export function Toggle({ label, checked = false, onChange, onValueChange, disabled = false, style }) {
  return <label className="outpost-toggle" style={style}><span>{label}</span><input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => emitValue(onChange, onValueChange, event.target.checked)} /><span aria-hidden="true"><i /></span></label>;
}

function cellValue(row, column, index) {
  if (Array.isArray(row)) return row[index];
  if (row && typeof row === "object") return row[column.key || column.label] ?? row.values?.[index] ?? row.cells?.[index];
  return "";
}

function numericValue(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const parsed = Number(String(value ?? "").replace(/[$,%\s,]/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

function rowToneAt(row, index, rowTone) {
  if (Array.isArray(rowTone) && rowTone[index]) return rowTone[index];
  return row && typeof row === "object" && !Array.isArray(row) ? row.tone : undefined;
}

const SUMMABLE_TYPES = new Set(["number", "currency", "compact", "bar"]);
const NUMERIC_TYPES = new Set(["number", "currency", "compact", "bar", "percent", "delta", "change", "multiplier", "duration"]);

function sortValue(value) {
  if (Array.isArray(value)) return value.length ? Number(value[value.length - 1]) : null;
  if (value && typeof value === "object" && !React.isValidElement(value)) return value.label ?? value.value ?? "";
  return value;
}

function rowKey(row, index) {
  if (row && typeof row === "object" && !Array.isArray(row) && row.id !== undefined) return String(row.id);
  const first = Array.isArray(row) ? row[0] : row?.cells?.[0] ?? row?.values?.[0];
  return typeof first === "string" || typeof first === "number" ? String(first) : String(index);
}

/** A `change` column compares two other columns, named by their keys in `current` and `previous`. */
function changeCellValue(row, column, columns) {
  const read = (key) => {
    const index = columns.findIndex((item) => item.key === key);
    const value = index < 0 ? row?.[key] : cellValue(row, columns[index], index);
    return typeof value === "number" && Number.isFinite(value) ? value : null;
  };
  const metric = columns.find((item) => item.key === column.current);
  return measureChange(read(column.current), read(column.previous), column.format || metric?.format || metric?.type);
}

function changeSortValue(change, column) {
  if (!change) return null;
  if (change.isNew) return Number.POSITIVE_INFINITY;
  return column.show === "absolute" || (change.rate && column.show !== "percent") ? change.absolute : change.relative;
}

function TableCell({ value, column, maximum }) {
  const number = typeof value === "number" ? value : null;
  if (column.type === "change") {
    const metric = column.metricFormat;
    return value ? <ChangeValue change={value} format={metric} show={column.show || "both"} goodDirection={column.goodDirection || "up"} /> : column.placeholder ?? null;
  }
  if ((value === null || value === undefined || value === "") && column.placeholder !== undefined) return column.placeholder;
  if (column.type === "delta" && number !== null) return <Delta value={number} format={column.format || "percent"} goodDirection={column.goodDirection || "up"} />;
  if (column.type === "status" && value) {
    const item = typeof value === "object" ? value : { label: value };
    return <Pill size="sm" tone={item.tone || "neutral"}>{item.label}</Pill>;
  }
  if (column.type === "sparkline" && Array.isArray(value)) return <Sparkline data={value} tone={column.tone} height={20} width={72} />;
  if (column.type === "link" && value && typeof value === "object") return <Link href={value.href}>{value.label}</Link>;
  const formatted = number !== null && column.type !== "text" ? formatValue(number, column.format || (column.type === "bar" ? "number" : column.type)) : value;
  if (column.type === "bar") {
    const numeric = numericValue(value);
    if (numeric === null) return formatted;
    return <span className="outpost-table-meter"><i><b style={{ width: `${maximum ? Math.max(0, numeric / maximum * 100) : 0}%` }} /></i><span>{formatted}</span></span>;
  }
  return formatted;
}

/**
 * Data table. Column `type` formats raw numbers (currency, percent, compact, multiplier,
 * duration), renders `delta`, `status`, `sparkline`, and `link` cells, and drives sorting.
 */
export function Table({
  headers,
  columns = [],
  rows = [],
  columnAlign = [],
  rowTone,
  framed = false,
  striped = false,
  stickyHeader = true,
  sortable = true,
  filterable = false,
  totals = false,
  totalsLabel = "Total",
  groupBy,
  stateKey = "",
  linked = true,
  onRowClick,
  emptyMessage = "No rows",
  caption = "",
  style,
}) {
  const normalized = (headers?.length ? headers : columns).map((column, index) => {
    const base = typeof column === "string" || typeof column === "number" ? { label: column, key: String(column) } : { type: "text", ...column };
    const type = base.type || "text";
    const align = columnAlign[index] || base.align || (NUMERIC_TYPES.has(type) || type === "sparkline" ? "right" : "left");
    return { ...base, align, type, label: base.label, key: base.key || String(base.label) };
  }).map((column, _index, list) => column.type === "change"
    ? { ...column, metricFormat: column.format || list.find((item) => item.key === column.current)?.format || list.find((item) => item.key === column.current)?.type }
    : column);
  const readCell = (row, column, index) => column.type === "change" ? changeCellValue(row, column, normalized) : cellValue(row, column, index);
  const [sort, setSort] = useCanvasState(stateKey ? `${stateKey}:sort` : "", { index: -1, direction: "asc" });
  const [query, setQuery] = useCanvasState(stateKey ? `${stateKey}:filter` : "", "");
  const [expandedKey, setExpandedKey] = useState(null);
  const detailId = useId();
  const rowIndices = useMemo(() => new Map(rows.map((row, index) => [row, index])), [rows]);
  const [highlight, setHighlight] = useCanvasHighlight();
  const filteredRows = useMemo(() => {
    const needle = String(query || "").trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter((row, rowIndex) => normalized.some((column, index) => {
      if (column.type === "change") return false;
      const value = sortValue(cellValue(row, column, index));
      return String(value ?? "").toLowerCase().includes(needle);
    }));
  }, [rows, query]);
  const visibleRows = useMemo(() => {
    if (sort.index < 0) return filteredRows;
    const column = normalized[sort.index];
    const factor = sort.direction === "asc" ? 1 : -1;
    return [...filteredRows].sort((left, right) => {
      if (column.type === "change") {
        const a = changeSortValue(readCell(left, column, sort.index), column) ?? Number.NEGATIVE_INFINITY;
        const b = changeSortValue(readCell(right, column, sort.index), column) ?? Number.NEGATIVE_INFINITY;
        return a === b ? 0 : (a < b ? -1 : 1) * factor;
      }
      const a = sortValue(cellValue(left, column, sort.index));
      const b = sortValue(cellValue(right, column, sort.index));
      const aNumber = numericValue(a);
      const bNumber = numericValue(b);
      if (aNumber !== null && bNumber !== null && (NUMERIC_TYPES.has(column.type) || column.type === "sparkline" || typeof a === "number")) return (aNumber - bNumber) * factor;
      return String(a ?? "").localeCompare(String(b ?? ""), undefined, { numeric: true, sensitivity: "base" }) * factor;
    });
  }, [filteredRows, sort.index, sort.direction]);
  const maxima = normalized.map((column, index) => column.type === "bar" ? Math.max(0, ...rows.map((row) => numericValue(cellValue(row, column, index)) || 0)) : 0);
  const sumRows = (list, isGroup = false) => {
    const sums = normalized.map((column, index) => {
      if (typeof column.total === "number") return isGroup ? null : column.total;
      if (index === 0 || column.total === "none" || !SUMMABLE_TYPES.has(column.type)) return null;
      const values = list.map((row) => cellValue(row, column, index)).filter((value) => typeof value === "number");
      return values.length ? values.reduce((sum, value) => sum + value, 0) : null;
    });
    // Change totals compare the totals of their two source columns.
    return sums.map((value, index) => {
      const column = normalized[index];
      if (column.type !== "change" || column.total === "none") return value;
      const at = (key) => sums[normalized.findIndex((item) => item.key === key)] ?? null;
      return measureChange(at(column.current), at(column.previous), column.metricFormat);
    });
  };
  const totalCell = (value, column) => {
    if (column.type === "change" && value && typeof value === "object" && "absolute" in value) return <TableCell value={value} column={column} />;
    if (typeof value === "number") return formatValue(value, column.format || (column.type === "bar" ? "number" : column.type));
    return value ?? null;
  };
  const groups = groupBy
    ? visibleRows.reduce((list, row) => {
      const name = String(row?.[groupBy] ?? "Other");
      const group = list.find((item) => item.name === name) || list[list.push({ name, rows: [] }) - 1];
      group.rows.push(row);
      return list;
    }, [])
    : [{ name: "", rows: visibleRows }];
  const totalRow = totals === true ? [totalsLabel, ...sumRows(filteredRows).slice(1)] : Array.isArray(totals) ? totals : null;
  const hasDetail = rows.some((row) => row && typeof row === "object" && !Array.isArray(row) && row.detail);
  const columnCount = Math.max(1, normalized.length + Number(hasDetail));
  const labelIndex = Math.max(0, normalized.findIndex((column) => column.type === "text" || column.type === "link"));
  const renderRow = (row, rowIndex) => {
    const tone = rowToneAt(row, rowIndex, rowTone);
    const key = rowKey(row, rowIndices.get(row));
    const detail = row && typeof row === "object" && !Array.isArray(row) ? row.detail : null;
    const isOpen = expandedKey === key;
    const labelValue = normalized[labelIndex] ? sortValue(cellValue(row, normalized[labelIndex], labelIndex)) : null;
    const label = typeof labelValue === "string" || typeof labelValue === "number" ? String(labelValue) : `Row ${rowIndices.get(row) + 1}`;
    const noteId = `${detailId}-${encodeURIComponent(key)}`;
    const interactive = Boolean(detail || onRowClick);
    const activate = () => {
      if (detail) setExpandedKey((current) => current === key ? null : key);
      onRowClick?.(row);
    };
    return (
      <React.Fragment key={key}>
        <tr
          className={classNames(tone && toneClass(tone), interactive && "is-interactive", linked && highlight === key && "is-highlighted", isOpen && "is-open")}
          onMouseEnter={linked ? () => setHighlight(key) : undefined}
          onMouseLeave={linked ? () => setHighlight(null) : undefined}
          onClick={interactive ? (event) => {
            if (!event.target.closest("button, a, input, select, textarea, summary, [role='button'], [contenteditable]") && !globalThis.getSelection?.()?.toString()) activate();
          } : undefined}
        >
          {normalized.map((column, index) => (
            <td key={`${column.label}-${index}`} data-type={column.type} style={{ textAlign: column.align }}>
              {index === 0 && tone ? <i className="outpost-row-dot" aria-hidden="true" /> : null}
              <span className="outpost-table-value"><TableCell value={readCell(row, column, index)} column={column} maximum={maxima[index]} /></span>
            </td>
          ))}
          {hasDetail ? <td className="outpost-table-disclosure-cell">{detail ? <button type="button" className="outpost-table-disclosure" aria-label={`${isOpen ? "Hide" : "Show"} details for ${label}`} aria-expanded={isOpen} aria-controls={noteId} onClick={activate}><CanvasChevron expanded={isOpen} /></button> : null}</td> : null}
        </tr>
        {detail && isOpen ? <tr className="outpost-row-detail"><td colSpan={columnCount}><div id={noteId} className="outpost-row-note" role="region" aria-label={`Details for ${label}`}>{detail}</div></td></tr> : null}
      </React.Fragment>
    );
  };
  return (
    <div className="outpost-table-block" style={style}>
      {filterable ? (
        <div className="outpost-table-tools">
          <input type="search" value={query} placeholder="Filter rows" onChange={(event) => setQuery(event.target.value)} aria-label="Filter rows" />
          {query ? <span>{`${filteredRows.length} of ${rows.length}`}</span> : null}
        </div>
      ) : null}
      <div className={classNames("outpost-table-wrap", framed && "is-framed", stickyHeader && "is-sticky", hasDetail && "has-details")}>
        <table className={striped ? "is-striped" : ""}>
          {caption ? <caption>{caption}</caption> : null}
          <thead>
            <tr>
              {normalized.map((column, index) => (
                <th key={`${column.label}-${index}`} style={{ textAlign: column.align }}>
                  {sortable
                    ? <button type="button" onClick={() => setSort((current) => current.index !== index ? { index, direction: NUMERIC_TYPES.has(column.type) ? "desc" : "asc" } : current.direction === (NUMERIC_TYPES.has(column.type) ? "desc" : "asc") ? { index, direction: NUMERIC_TYPES.has(column.type) ? "asc" : "desc" } : { index: -1, direction: "asc" })}>{column.label}<span aria-hidden="true">{sort.index === index ? sort.direction === "asc" ? "↑" : "↓" : ""}</span></button>
                    : column.label}
                </th>
              ))}
              {hasDetail ? <th className="outpost-table-disclosure-cell" scope="col" aria-label="Details" /> : null}
            </tr>
          </thead>
          <tbody>
            {visibleRows.length ? groups.map((group) => (
              <React.Fragment key={group.name || "rows"}>
                {group.name ? (
                  <tr className="outpost-row-group">
                    {sumRows(group.rows, true).map((total, index) => (
                      <td key={index} style={{ textAlign: normalized[index].align }}>
                        {index === 0 ? <>{group.name}<small>{group.rows.length}</small></> : total !== null ? totalCell(total, normalized[index]) : null}
                      </td>
                    ))}
                    {hasDetail ? <td /> : null}
                  </tr>
                ) : null}
                {group.rows.map(renderRow)}
              </React.Fragment>
            )) : (
              <tr><td colSpan={columnCount} className="outpost-table-empty">{query ? "No rows match the filter" : emptyMessage}</td></tr>
            )}
          </tbody>
          {totalRow && visibleRows.length ? (
            <tfoot>
              <tr>
                {normalized.map((column, index) => (
                  <td key={`${column.label}-${index}`} style={{ textAlign: column.align }}>
                    {totalCell(totalRow[index], column)}
                  </td>
                ))}
                {hasDetail ? <td /> : null}
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
    </div>
  );
}

function formatNumber(value, prefix = "", suffix = "") {
  const number = Number(value);
  if (!Number.isFinite(number)) return "";
  const text = Math.abs(number) >= 10000 ? `${Math.round(number / 1000)}k` : Math.abs(number) >= 1000 ? `${Number((number / 1000).toFixed(1))}k` : Number.isInteger(number) ? String(number) : String(Number(number.toFixed(2)));
  return `${prefix}${text}${suffix}`;
}

const TONE_HEX = THEME_KIND === "light" ? {
  neutral: "#696969", info: "#2f63c9", success: "#1f9a73", warning: "#b8730c", danger: "#d24a36",
  ...OUTPOST_LIGHT.category,
} : {
  neutral: "#adadad", info: "#86aef6", success: "#55c7a2", warning: "#f2a337", danger: "#ef725f",
  gray: "#adadad", purple: "#9386F2", green: "#55c7a2", yellow: "#f2a337", cyan: "#81A1C1",
  pink: "#B48EAD", blue: "#86aef6", orange: "#f2a337", red: "#ef725f",
};
const SERIES_HEX = THEME_KIND === "light"
  ? ["#2f63c9", "#1f9a73", "#c9700e", "#6a5ad6", "#4f7aa0", "#9a5f8f", "#3d4fa8", "#d24a36", "#a8870c", "#1d7a6d", "#7c69c4", "#696969"]
  : ["#86aef6", "#55c7a2", "#f2a337", "#9386F2", "#81A1C1", "#B48EAD", "#5A6CC0", "#ef725f", "#E8C030", "#2A9A8A", "#AA98D8", "#adadad"];
const CHART_INK = {
  tick: ACTIVE_TOKENS.text.tertiary,
  line: ACTIVE_TOKENS.stroke.primary,
  cursor: ACTIVE_TOKENS.fill.tertiary,
  background: ACTIVE_TOKENS.bg.editor,
};

function toneHex(tone, index = 0) {
  const name = String(tone || "").trim();
  return TONE_HEX[name] || SERIES_HEX[index % SERIES_HEX.length];
}

function chartRows(categories, series, scale = (value) => value) {
  return categories.map((category, index) => {
    const row = { category };
    series.forEach((item) => { row[item.name] = scale(Number(item.data?.[index]) || 0, item, index); });
    return row;
  });
}

function ChartFrame({ title, xLabel, yLabel, source, timeRange, series = [], style, children }) {
  return (
    <figure className="outpost-chart" style={style}>
      {title || yLabel ? <figcaption>{title ? <strong>{title}</strong> : null}{yLabel ? <span>{yLabel}</span> : null}</figcaption> : null}
      {children}
      {series.length > 1 ? <ul>{series.map((item, index) => <li key={item.name} className={toneClass(item.tone, index)}><i />{item.name}</li>)}</ul> : null}
      {xLabel ? <div className="outpost-chart-x-label">{xLabel}</div> : null}
      {source || timeRange ? <small>{[source, timeRange].filter(Boolean).join(" · ")}</small> : null}
    </figure>
  );
}

function ChartTooltip({ active, payload, label, valuePrefix = "", valueSuffix = "" }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="outpost-chart-tooltip is-static">
      {label ? <strong>{label}</strong> : null}
      {payload.map((entry) => (
        <span key={entry.name}><i style={{ background: entry.color }} />{entry.name}: {formatNumber(entry.value, valuePrefix, valueSuffix)}</span>
      ))}
    </div>
  );
}

function chartDomain(series, referenceLines, beginAtZero, yMin, yMax) {
  const values = [...series.flatMap((item) => item.data || []), ...referenceLines.map((line) => line.value)].filter(Number.isFinite);
  let min = Number.isFinite(yMin) ? yMin : beginAtZero ? Math.min(0, ...values) : Math.min(...values);
  let max = Number.isFinite(yMax) ? yMax : Math.max(...values);
  if (!Number.isFinite(min)) min = 0;
  if (!Number.isFinite(max)) max = 1;
  if (min === max) max = min + 1;
  return [min, max];
}

function annotationLines(annotations = [], categories = []) {
  return annotations.filter((note) => categories.includes(note.category)).map((note, index) => {
    const nearEnd = categories.indexOf(note.category) > (categories.length - 1) * 0.6;
    return (
      <ReferenceLine
        key={`note-${note.category}-${index}`}
        x={note.category}
        stroke={toneHex(note.tone || "neutral", 11)}
        strokeDasharray="2 3"
        label={{ value: note.label, fill: toneHex(note.tone || "neutral", 11), fontSize: 11, position: nearEnd ? "insideTopRight" : "insideTopLeft", offset: 6 }}
      />
    );
  });
}

const AXIS_TICK = { fill: CHART_INK.tick, fontSize: 11, fontFamily: "inherit" };
const AXIS_LINE = { stroke: CHART_INK.line };

export function LineChart({
  title, categories = [], series = [], xLabel = "", yLabel = "", valuePrefix = "", valueSuffix = "",
  fill = true, showValues = false, showHoverGuide = true, beginAtZero = true, yMin, yMax, referenceLines = [],
  annotations = [], source = "", timeRange = "", height, linked = true, style,
}) {
  const [highlight] = useCanvasHighlight();
  const focused = linked && categories.includes(highlight) ? highlight : null;
  const plotHeight = height || 260;
  const rows = chartRows(categories, series);
  const Chart = fill ? RechartsAreaChart : RechartsLineChart;
  const domain = chartDomain(series, referenceLines, beginAtZero, yMin, yMax);
  return (
    <ChartFrame title={title} xLabel={xLabel} yLabel={yLabel} source={source} timeRange={timeRange} series={series} style={style}>
      <div className="outpost-chart-stage" style={{ height: plotHeight }}>
        <ResponsiveContainer width="100%" height="100%">
          <Chart data={rows} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke={CHART_INK.line} />
            <XAxis dataKey="category" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} interval="preserveStartEnd" />
            <YAxis domain={domain} tick={AXIS_TICK} axisLine={false} tickLine={false} width={44} tickFormatter={(value) => formatNumber(value, valuePrefix, valueSuffix)} />
            <Tooltip isAnimationActive={false} animationDuration={0} content={<ChartTooltip valuePrefix={valuePrefix} valueSuffix={valueSuffix} />} cursor={showHoverGuide ? { stroke: CHART_INK.tick, strokeWidth: 1 } : false} />
            {referenceLines.map((line, index) => (
              <ReferenceLine key={`${line.value}-${index}`} y={line.value} stroke={toneHex(line.tone, 11)} strokeDasharray="3 3" label={line.label ? { value: line.label, fill: CHART_INK.tick, fontSize: 11, position: "right" } : undefined} />
            ))}
            {annotationLines(annotations, categories)}
            {focused ? <ReferenceLine x={focused} stroke={CHART_INK.tick} strokeWidth={1} /> : null}
            {series.map((item, index) => {
              const color = toneHex(item.tone, index);
              return fill
                ? <Area key={item.name} type="monotone" dataKey={item.name} stroke={color} fill={color} fillOpacity={0.16} strokeWidth={2} dot={false} activeDot={{ r: 4, strokeWidth: 0 }}>{showValues ? <LabelList dataKey={item.name} position="top" fill={CHART_INK.tick} fontSize={11} formatter={(value) => formatNumber(value, valuePrefix, valueSuffix)} /> : null}</Area>
                : <Line key={item.name} type="monotone" dataKey={item.name} stroke={color} strokeWidth={2} dot={false} activeDot={{ r: 4, strokeWidth: 0 }}>{showValues ? <LabelList dataKey={item.name} position="top" fill={CHART_INK.tick} fontSize={11} formatter={(value) => formatNumber(value, valuePrefix, valueSuffix)} /> : null}</Line>;
            })}
          </Chart>
        </ResponsiveContainer>
      </div>
    </ChartFrame>
  );
}

export function AreaChart(props) {
  return <LineChart {...props} fill={props.fill ?? true} />;
}

export function SparkChart({ categories = [], series = [], fill = true, height = 48, style }) {
  const rows = chartRows(categories, series);
  return (
    <div className="outpost-spark" style={mergeStyle({ height }, style)}>
      <ResponsiveContainer width="100%" height="100%">
        <RechartsAreaChart data={rows} margin={{ top: 2, right: 0, left: 0, bottom: 2 }}>
          {series.map((item, index) => {
            const color = toneHex(item.tone, index);
            return <Area key={item.name} type="monotone" dataKey={item.name} stroke={color} fill={fill ? color : "transparent"} fillOpacity={fill ? 0.16 : 0} strokeWidth={1.5} dot={false} isAnimationActive={false} />;
          })}
        </RechartsAreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function BarChart({
  title, categories = [], series = [], xLabel = "", yLabel = "", valuePrefix = "", valueSuffix = "",
  stacked = false, normalized = false, horizontal = false, showValues = false, beginAtZero = true, yMin, yMax,
  referenceLines = [], source = "", timeRange = "", height, linked = true, style,
}) {
  const [highlight] = useCanvasHighlight();
  const focused = linked && categories.includes(highlight) ? highlight : null;
  const totals = categories.map((_, index) => series.reduce((sum, item) => sum + (Number(item.data?.[index]) || 0), 0));
  const rows = chartRows(categories, series, (value, _item, index) => normalized ? value / (totals[index] || 1) * 100 : value);
  const plotHeight = height || (horizontal ? Math.max(220, categories.length * 36 + 24) : 260);
  const domain = normalized ? [0, 100] : chartDomain(series, referenceLines, stacked || beginAtZero, stacked ? undefined : yMin, stacked ? undefined : yMax);
  const stackId = stacked || normalized ? "stack" : undefined;
  const categoryAxis = <XAxis {...(horizontal ? { type: "number", domain } : { dataKey: "category" })} tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} interval="preserveStartEnd" tickFormatter={horizontal ? (value) => formatNumber(value, valuePrefix, valueSuffix) : undefined} />;
  const valueAxis = <YAxis {...(horizontal ? { type: "category", dataKey: "category", width: 88 } : { domain, width: 44, tickFormatter: (value) => formatNumber(value, valuePrefix, valueSuffix) })} tick={AXIS_TICK} axisLine={false} tickLine={false} />;
  return (
    <ChartFrame title={title} xLabel={xLabel} yLabel={yLabel} source={source} timeRange={timeRange} series={series} style={style}>
      <div className="outpost-chart-stage" style={{ height: plotHeight }}>
        <ResponsiveContainer width="100%" height="100%">
          <RechartsBarChart data={rows} layout={horizontal ? "vertical" : "horizontal"} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={horizontal} horizontal={!horizontal} stroke={CHART_INK.line} />
            {horizontal ? valueAxis : categoryAxis}
            {horizontal ? categoryAxis : valueAxis}
            <Tooltip isAnimationActive={false} animationDuration={0} content={<ChartTooltip valuePrefix={valuePrefix} valueSuffix={normalized ? "" : valueSuffix} />} cursor={{ fill: CHART_INK.cursor }} />
            {referenceLines.map((line, index) => (
              <ReferenceLine key={`${line.value}-${index}`} {...(horizontal ? { x: line.value } : { y: line.value })} stroke={toneHex(line.tone, 11)} strokeDasharray="3 3" label={line.label ? { value: line.label, fill: CHART_INK.tick, fontSize: 11 } : undefined} />
            ))}
            {series.map((item, index) => (
              <Bar key={item.name} dataKey={item.name} fill={toneHex(item.tone, series.length === 1 ? 0 : index)} stackId={stackId} radius={stacked || normalized ? [0, 0, 0, 0] : [2, 2, 0, 0]} maxBarSize={28}>
                {showValues && !stacked ? <LabelList dataKey={item.name} position={horizontal ? "right" : "top"} fill={CHART_INK.tick} fontSize={11} formatter={(value) => formatNumber(value, valuePrefix, valueSuffix)} /> : null}
                {rows.map((row, rowIndex) => <Cell key={rowIndex} fill={toneHex(item.tone, series.length === 1 ? rowIndex : index)} fillOpacity={focused && row.category !== focused ? 0.28 : 1} />)}
              </Bar>
            ))}
          </RechartsBarChart>
        </ResponsiveContainer>
      </div>
    </ChartFrame>
  );
}

export function PieChart({ title, data, slices = [], valuePrefix = "", valueSuffix = "", donut = false, source = "", timeRange = "", size = 220, style }) {
  const points = (data?.length ? data : slices).map((slice, index) => ({ ...slice, fill: toneHex(slice.tone, index) }));
  const total = points.reduce((sum, item) => sum + Math.max(0, Number(item.value) || 0), 0) || 1;
  return (
    <ChartFrame title={title} source={source} timeRange={timeRange} series={[]} style={style}>
      <div className="outpost-pie-layout">
        <div className="outpost-pie-stage" style={{ width: size, height: size }}>
          <ResponsiveContainer width="100%" height="100%">
            <RechartsPieChart>
              <Pie data={points} dataKey="value" nameKey="label" innerRadius={donut ? "58%" : 0} outerRadius="80%" stroke={CHART_INK.background} strokeWidth={2} paddingAngle={points.length > 1 ? 1.5 : 0}>
                {points.map((slice) => <Cell key={slice.label} fill={slice.fill} />)}
              </Pie>
              <Tooltip isAnimationActive={false} animationDuration={0} content={<ChartTooltip valuePrefix={valuePrefix} valueSuffix={valueSuffix} />} />
            </RechartsPieChart>
          </ResponsiveContainer>
          {donut ? <strong className="outpost-pie-total">{formatNumber(total, valuePrefix, valueSuffix)}</strong> : null}
        </div>
        <div className="outpost-pie-legend">
          {points.map((slice, index) => (
            <div key={slice.label} className={toneClass(slice.tone, index)}>
              <i /><span>{slice.label}</span><strong>{Math.round(Number(slice.value || 0) / total * 100)}%</strong>
            </div>
          ))}
        </div>
      </div>
    </ChartFrame>
  );
}

export function DonutChart(props) {
  return <PieChart {...props} donut={props.donut ?? true} />;
}

export function DiffStats({ additions = 0, deletions = 0, files = 0, style }) {
  if (!additions && !deletions && !files) return null;
  return (
    <span className="outpost-diff-stats" style={style}>
      {additions > 0 ? <span className="is-add">+{additions}</span> : null}
      {deletions > 0 ? <span className="is-remove">-{deletions}</span> : null}
      {files ? <span>{files} files</span> : null}
    </span>
  );
}

function languageFromPath(path = "", language = "") {
  if (language) return String(language).toLowerCase();
  const extension = String(path).split(".").pop()?.toLowerCase();
  return ({ ts: "typescript", tsx: "typescript", js: "javascript", jsx: "javascript", py: "python", rb: "ruby", rs: "rust", go: "go", css: "css", json: "json", md: "markdown" })[extension] || extension || "";
}

function highlightLine(content, language) {
  if (!language) return content;
  const keywords = {
    typescript: /\b(export|import|from|const|let|var|function|return|type|interface|async|await|class|extends|new|if|else|for|while|of|in)\b/g,
    javascript: /\b(export|import|from|const|let|var|function|return|async|await|class|extends|new|if|else|for|while)\b/g,
    python: /\b(def|class|return|import|from|as|if|elif|else|for|while|with|try|except|async|await)\b/g,
    json: /\b(true|false|null)\b/g,
  }[language];
  if (!keywords) return content;
  const parts = [];
  let last = 0;
  let match;
  let index = 0;
  const source = String(content ?? "");
  while ((match = keywords.exec(source))) {
    if (match.index > last) parts.push(source.slice(last, match.index));
    parts.push(<em key={index++} className="outpost-tok">{match[0]}</em>);
    last = match.index + match[0].length;
  }
  if (last < source.length) parts.push(source.slice(last));
  return parts;
}

function parseDiffValue(value) {
  return String(value || "").split("\n").map((line) => ({
    type: line.startsWith("+") ? "added" : line.startsWith("-") ? "removed" : "unchanged",
    content: line,
  }));
}

export function DiffView({
  lines,
  value = "",
  path = "",
  language,
  showLineNumbers = true,
  coloredLineNumbers = true,
  showAccentStrip = true,
  style,
}) {
  const rows = (Array.isArray(lines) && lines.length ? lines : parseDiffValue(value)).map((line, index) => ({
    type: line.type || "unchanged",
    content: line.content ?? "",
    lineNumber: line.lineNumber ?? index + 1,
  }));
  const lang = languageFromPath(path, language);
  return (
    <pre className={classNames("outpost-diff", showAccentStrip && "has-strip")} aria-label={`${lang || "plain"} diff`} style={style}>
      {rows.map((line, index) => (
        <span key={index} className={classNames(line.type === "added" && "is-add", line.type === "removed" && "is-remove")}>
          {showLineNumbers ? <b className={classNames("outpost-diff-num", coloredLineNumbers && line.type !== "unchanged" && `is-${line.type}`)}>{line.lineNumber}</b> : null}
          <code>{highlightLine(line.content || " ", lang)}</code>
        </span>
      ))}
    </pre>
  );
}

function FormattedTooltip({ active, payload, label, formats = {}, fallback }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="outpost-chart-tooltip is-static">
      {label ? <strong>{label}</strong> : null}
      {payload.filter((entry) => entry.name !== "__base").map((entry) => (
        <span key={entry.name}><i style={{ background: entry.color || entry.payload?.fill }} />{entry.name}: {formatValue(entry.value, formats[entry.name] || fallback)}</span>
      ))}
    </div>
  );
}

/** Bars and lines on one plot with independent left and right axes. Spend vs conversions. */
export function ComboChart({
  title, categories = [], bars = [], lines = [], barFormat, lineFormat, barLabel = "", lineLabel = "", xLabel = "",
  annotations = [], source = "", timeRange = "", height = 260, linked = true, style,
}) {
  const [highlight] = useCanvasHighlight();
  const focused = linked && categories.includes(highlight) ? highlight : null;
  const all = [...bars, ...lines];
  const rows = chartRows(categories, all);
  const formats = Object.fromEntries([...bars.map((item) => [item.name, barFormat]), ...lines.map((item) => [item.name, lineFormat])]);
  const legend = [...bars.map((item, index) => ({ ...item, tone: item.tone || SERIES_TONE_NAMES[index] })), ...lines.map((item, index) => ({ ...item, tone: item.tone || SERIES_TONE_NAMES[bars.length + index] }))];
  const axisLabel = [barLabel && `Bars: ${barLabel}`, lineLabel && `Line: ${lineLabel}`].filter(Boolean).join(" · ");
  return (
    <ChartFrame title={title} xLabel={xLabel} yLabel={axisLabel} source={source} timeRange={timeRange} series={legend} style={style}>
      <div className="outpost-chart-stage" style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <RechartsComposedChart data={rows} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke={CHART_INK.line} />
            <XAxis dataKey="category" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} interval="preserveStartEnd" />
            <YAxis yAxisId="bars" tick={AXIS_TICK} axisLine={false} tickLine={false} width={48} tickFormatter={(value) => formatValue(value, compactFormat(barFormat))} />
            <YAxis yAxisId="lines" orientation="right" tick={AXIS_TICK} axisLine={false} tickLine={false} width={44} tickFormatter={(value) => formatValue(value, compactFormat(lineFormat))} />
            <Tooltip isAnimationActive={false} content={<FormattedTooltip formats={formats} />} cursor={{ fill: CHART_INK.cursor }} />
            {annotationLines(annotations, categories).map((line) => React.cloneElement(line, { yAxisId: "bars" }))}
            {bars.map((item, index) => (
              <Bar key={item.name} yAxisId="bars" dataKey={item.name} fill={toneHex(legend[index].tone, index)} radius={[2, 2, 0, 0]} maxBarSize={26} isAnimationActive={MOTION}>
                {rows.map((row, rowIndex) => <Cell key={rowIndex} fill={toneHex(legend[index].tone, index)} fillOpacity={focused && row.category !== focused ? 0.28 : 0.9} />)}
              </Bar>
            ))}
            {lines.map((item, index) => (
              <Line key={item.name} yAxisId="lines" type="monotone" dataKey={item.name} stroke={toneHex(legend[bars.length + index].tone, bars.length + index)} strokeWidth={2} dot={{ r: 2.5, strokeWidth: 0, fill: toneHex(legend[bars.length + index].tone, bars.length + index) }} activeDot={{ r: 4, strokeWidth: 0 }} isAnimationActive={MOTION} />
            ))}
          </RechartsComposedChart>
        </ResponsiveContainer>
      </div>
    </ChartFrame>
  );
}

const SERIES_TONE_NAMES = ["info", "success", "warning", "purple", "cyan", "orange", "pink", "blue", "danger"];

function compactFormat(format) {
  const spec = formatSpec(format);
  if (spec.type === "currency") return { ...spec, compact: true, decimals: 0 };
  if (spec.type === "number") return { type: "compact" };
  return spec;
}

/** Explains how a total moved from one value to another, step by step. */
/** Splits a label into at most `lines` lines of `width` characters, ending with an ellipsis when it does not fit. */
export function wrapCategoryLabel(text, width, lines = 2) {
  const limit = Math.max(3, Math.floor(width));
  const words = String(text ?? "").split(/\s+/).filter(Boolean);
  const out = [];
  let line = "";
  let index = 0;
  for (; index < words.length; index += 1) {
    const next = line ? `${line} ${words[index]}` : words[index];
    if (next.length <= limit) {
      line = next;
      continue;
    }
    if (out.length === lines - 1) break;
    if (line) out.push(line);
    line = words[index];
  }
  if (line) out.push(line);
  const truncated = index < words.length;
  return out.map((item, position) => (item.length > limit || (truncated && position === out.length - 1) ? `${item.slice(0, limit - 1).trimEnd()}…` : item));
}

/** Category tick that wraps long names onto two lines sized to its slot, with the full name on hover. */
function WrappedCategoryTick({ x, y, payload, width = 0, visibleTicksCount = 1 }) {
  const slot = width && visibleTicksCount ? width / visibleTicksCount : 80;
  const lines = wrapCategoryLabel(payload?.value, (slot - 4) / 5.6);
  return (
    <text x={x} y={y + 12} textAnchor="middle" fill={CHART_INK.tick} fontSize={11}>
      <title>{String(payload?.value ?? "")}</title>
      {lines.map((line, index) => <tspan key={index} x={x} dy={index ? 13 : 0}>{line}</tspan>)}
    </text>
  );
}

export function WaterfallChart({
  title, start, steps = [], end, format, goodDirection = "up", xLabel = "", yLabel = "", source = "", timeRange = "", height = 280, style,
}) {
  let running = Number(start?.value) || 0;
  const rows = [{ category: start?.label || "Start", __base: 0, value: running, change: running, kind: "total" }];
  steps.forEach((step) => {
    const change = Number(step.value) || 0;
    const next = running + change;
    rows.push({ category: step.label, __base: Math.min(running, next), value: Math.abs(change), change, kind: "step" });
    running = next;
  });
  rows.push({ category: end?.label || "End", __base: 0, value: running, change: running, kind: "total" });
  const fillFor = (row) => row.kind === "total" ? toneHex("neutral", 11) : toneHex(changeTone(row.change, goodDirection), 0);
  const label = (props) => {
    const row = rows[props.index];
    if (!row) return null;
    const text = row.kind === "total" ? formatValue(row.change, compactFormat(format)) : formatValue(row.change, { ...compactFormat(format), signed: true });
    return <text x={props.x + props.width / 2} y={props.y - 6} textAnchor="middle" fill={CHART_INK.tick} fontSize={11}>{text}</text>;
  };
  return (
    <ChartFrame title={title} xLabel={xLabel} yLabel={yLabel} source={source} timeRange={timeRange} style={style}>
      <div className="outpost-chart-stage" style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <RechartsBarChart data={rows} margin={{ top: 20, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke={CHART_INK.line} />
            <XAxis dataKey="category" tick={<WrappedCategoryTick />} axisLine={AXIS_LINE} tickLine={false} interval={0} height={34} />
            <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} width={48} tickFormatter={(value) => formatValue(value, compactFormat(format))} />
            <Tooltip
              isAnimationActive={false}
              cursor={{ fill: CHART_INK.cursor }}
              content={({ active, payload, label: category }) => {
                const row = active && payload?.[0]?.payload;
                if (!row) return null;
                return <div className="outpost-chart-tooltip is-static"><strong>{category}</strong><span>{row.kind === "total" ? formatValue(row.change, format) : formatValue(row.change, { ...formatSpec(format), signed: true })}</span></div>;
              }}
            />
            <Bar dataKey="__base" stackId="waterfall" fill="transparent" isAnimationActive={false} />
            <Bar dataKey="value" stackId="waterfall" maxBarSize={40} label={label} isAnimationActive={MOTION}>
              {rows.map((row, index) => <Cell key={index} fill={fillFor(row)} />)}
            </Bar>
          </RechartsBarChart>
        </ResponsiveContainer>
      </div>
    </ChartFrame>
  );
}

/** Stage-by-stage drop-off with the conversion rate between each step. */
export function FunnelChart({ title, steps = [], format, source = "", timeRange = "", style }) {
  const max = Math.max(0, ...steps.map((step) => Number(step.value) || 0)) || 1;
  const min = Math.min(...steps.map((step) => Number(step.value) || 0).filter((value) => value > 0), max);
  const logScale = max / Math.max(1, min) > 40;
  const widthFor = (value) => logScale ? Math.log10(value + 1) / Math.log10(max + 1) * 100 : value / max * 100;
  const first = Number(steps[0]?.value) || 0;
  const last = Number(steps[steps.length - 1]?.value) || 0;
  return (
    <ChartFrame title={title} source={source} timeRange={timeRange} style={style}>
      <ol className="outpost-funnel">
        {steps.map((step, index) => {
          const value = Number(step.value) || 0;
          const previous = index ? Number(steps[index - 1].value) || 0 : 0;
          return (
            <li key={step.label} className={toneClass(step.tone || "info")} style={{ "--i": index }}>
              <div className="outpost-funnel-label">
                <span>{step.label}</span>
                <strong>{formatValue(value, step.format || format)}</strong>
              </div>
              <div className="outpost-funnel-track"><b style={{ width: `${Math.max(1.5, widthFor(value))}%` }} /></div>
              {index ? <small>{`${formatValue(previous ? value / previous : 0, { type: "percent", decimals: 1 })} of ${steps[index - 1].label.toLowerCase()}`}</small> : <small>Starting volume</small>}
            </li>
          );
        })}
      </ol>
      {steps.length > 1 && first ? <div className="outpost-funnel-total">{`${formatValue(last / first, { type: "percent", decimals: 2 })} end to end`}{logScale ? <small>Bar lengths use a log scale</small> : null}</div> : null}
    </ChartFrame>
  );
}

/** Two-metric comparison with optional quadrant lines. Find what to scale and what to cut. */
export function ScatterChart({
  title, points = [], xLabel = "", yLabel = "", xFormat, yFormat, xReference, yReference, quadrantLabels = {},
  source = "", timeRange = "", height = 300, showLabels = true, linked = true, style,
}) {
  const [highlight, setHighlight] = useCanvasHighlight();
  const data = points.map((point, index) => ({ ...point, fill: toneHex(point.tone, index), size: Number(point.size) || 1 }));
  const sizes = data.map((point) => point.size);
  const sized = Math.max(...sizes) !== Math.min(...sizes);
  const corner = (position, text) => text ? <span className={`outpost-quadrant-label is-${position}`}>{text}</span> : null;
  return (
    <ChartFrame title={title} xLabel={xLabel} yLabel={yLabel} source={source} timeRange={timeRange} style={style}>
      <div className="outpost-chart-stage" style={{ height }}>
        {corner("tl", quadrantLabels.topLeft)}{corner("tr", quadrantLabels.topRight)}{corner("bl", quadrantLabels.bottomLeft)}{corner("br", quadrantLabels.bottomRight)}
        <ResponsiveContainer width="100%" height="100%">
          <RechartsScatterChart margin={{ top: 12, right: 16, left: 0, bottom: 0 }}>
            <CartesianGrid stroke={CHART_INK.line} />
            <XAxis type="number" dataKey="x" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} tickFormatter={(value) => formatValue(value, compactFormat(xFormat))} domain={["auto", "auto"]} />
            <YAxis type="number" dataKey="y" tick={AXIS_TICK} axisLine={false} tickLine={false} width={48} tickFormatter={(value) => formatValue(value, compactFormat(yFormat))} domain={["auto", "auto"]} />
            <ZAxis type="number" dataKey="size" range={sized ? [40, 400] : [70, 70]} />
            {Number.isFinite(xReference) ? <ReferenceLine x={xReference} stroke={CHART_INK.tick} strokeDasharray="3 3" /> : null}
            {Number.isFinite(yReference) ? <ReferenceLine y={yReference} stroke={CHART_INK.tick} strokeDasharray="3 3" /> : null}
            <Tooltip
              isAnimationActive={false}
              cursor={false}
              content={({ active, payload }) => {
                const point = active && payload?.[0]?.payload;
                if (!point) return null;
                return <div className="outpost-chart-tooltip is-static"><strong>{point.label}</strong><span>{`${xLabel || "x"}: ${formatValue(point.x, xFormat)}`}</span><span>{`${yLabel || "y"}: ${formatValue(point.y, yFormat)}`}</span></div>;
              }}
            />
            <Scatter
              data={data}
              isAnimationActive={MOTION}
              onMouseEnter={linked ? (point) => setHighlight(String(point?.id ?? point?.label ?? point?.payload?.label)) : undefined}
              onMouseLeave={linked ? () => setHighlight(null) : undefined}
            >
              {data.map((point, index) => <Cell key={index} fill={point.fill} fillOpacity={highlight && data.some((item) => String(item.id ?? item.label) === highlight) && String(point.id ?? point.label) !== highlight ? 0.25 : 0.85} />)}
              {showLabels && data.length <= 14 ? <LabelList dataKey="label" content={ScatterPointLabel} /> : null}
            </Scatter>
          </RechartsScatterChart>
        </ResponsiveContainer>
      </div>
    </ChartFrame>
  );
}

function ScatterPointLabel({ x, y, width, value }) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return <text x={x + (width || 0) / 2} y={y - 6} textAnchor="middle" fill={CHART_INK.tick} fontSize={11} style={{ whiteSpace: "pre" }}>{value}</text>;
}

/** Two-dimensional intensity grid, such as conversions by weekday and hour. */
export function Heatmap({ title, rows = [], columns = [], values = [], format, tone = "info", lowLabel = "Less", highLabel = "More", source = "", timeRange = "", style }) {
  const [active, setActive] = useState(null);
  const flat = values.flat().map(Number).filter(Number.isFinite);
  const min = Math.min(...flat, 0);
  const max = Math.max(...flat, 1);
  const color = toneHex(tone, 0);
  const shade = (value) => `color-mix(in srgb, ${color} ${Math.round(8 + (value - min) / (max - min || 1) * 82)}%, transparent)`;
  const readout = active ? `${rows[active.row]} · ${columns[active.column]}: ${formatValue(values[active.row]?.[active.column], format)}` : `Hover a cell · peak ${formatValue(max, format)}`;
  return (
    <ChartFrame title={title} source={source} timeRange={timeRange} style={style}>
      <div className="outpost-heatmap" style={{ gridTemplateColumns: `auto repeat(${columns.length}, minmax(0, 1fr))` }} onMouseLeave={() => setActive(null)}>
        <span />
        {columns.map((column, index) => <span key={column} className="outpost-heatmap-col">{columns.length > 12 && index % 3 ? "" : column}</span>)}
        {rows.map((row, rowIndex) => (
          <React.Fragment key={row}>
            <span className="outpost-heatmap-row">{row}</span>
            {columns.map((column, columnIndex) => {
              const value = Number(values[rowIndex]?.[columnIndex]) || 0;
              const isActive = active?.row === rowIndex && active?.column === columnIndex;
              return <i key={column} className={isActive ? "is-active" : ""} style={{ background: shade(value) }} onMouseEnter={() => setActive({ row: rowIndex, column: columnIndex })} aria-label={`${row} ${column}: ${formatValue(value, format)}`} />;
            })}
          </React.Fragment>
        ))}
      </div>
      <div className="outpost-heatmap-foot">
        <span>{readout}</span>
        <span className="outpost-heatmap-scale">{lowLabel}{[0.1, 0.35, 0.6, 0.85].map((step) => <i key={step} style={{ background: shade(min + (max - min) * step) }} />)}{highLabel}</span>
      </div>
    </ChartFrame>
  );
}

/** Progress toward a goal, with an optional pace marker for where you should be by now. */
export function ProgressToTarget({ label, value = 0, target = 1, expected, format, goodDirection = "up", detail, style }) {
  const percent = target ? Math.max(0, Math.min(100, value / target * 100)) : 0;
  const pace = Number.isFinite(expected) && target ? Math.max(0, Math.min(100, expected / target * 100)) : null;
  const gap = Number.isFinite(expected) && expected ? (value - expected) / expected : null;
  const tone = gap === null ? "info" : Math.abs(gap) < 0.03 ? "neutral" : changeTone(gap, goodDirection);
  const amount = gap === null ? "" : formatValue(Math.abs(gap), "percent");
  const status = gap === null
    ? `${Math.round(percent)}% of target`
    : Math.abs(gap) < 0.03
      ? "On pace"
      : goodDirection === "down"
        ? `${gap > 0 ? "Over" : "Under"} pace by ${amount}`
        : `${gap > 0 ? "Ahead of" : "Behind"} pace by ${amount}`;
  return (
    <div className={classNames("outpost-target", toneClass(tone))} style={style}>
      <div className="outpost-target-head">
        <span>{label}</span>
        <strong>{formatValue(value, format)}<small>{` of ${formatValue(target, format)}`}</small></strong>
      </div>
      <div className="outpost-target-track" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={target} aria-valuenow={value}>
        <b style={{ width: `${percent}%` }} />
        {pace !== null ? <span className="outpost-target-pace" style={{ left: `${pace}%` }} title={`Expected by now: ${formatValue(expected, format)}`} /> : null}
      </div>
      <div className="outpost-target-foot"><span className="outpost-target-status">{status}</span>{detail ? <span>{detail}</span> : null}</div>
    </div>
  );
}

/** The one-sentence answer at the top of a report. */
export function Verdict({ label = "Verdict", title, children, tone = "info", style }) {
  return (
    <section className={classNames("outpost-verdict", toneClass(tone))} style={style}>
      <span className="outpost-verdict-label"><i aria-hidden="true" />{label}</span>
      {title ? <p className="outpost-verdict-title">{title}</p> : null}
      {children ? <div className="outpost-verdict-body">{children}</div> : null}
    </section>
  );
}

function formatType(format) {
  const type = typeof format === "object" && format ? format.type : format;
  return ["number", "currency", "percent", "points", "compact", "duration", "multiplier"].includes(type) ? type : "number";
}

/**
 * A period-over-period report from rows: totals as Stat tiles, the chart
 * that explains the change, and a table by `dimension`. Rows carry a `period`
 * column ("current" or "previous" by default). Metrics are columns to sum, or
 * `ratio: [numerator, denominator]` for rates such as cost per lead, so every
 * number is computed from the data instead of written by hand.
 */
export function PeriodReport({
  rows,
  dataset,
  dimension,
  dimensionLabel,
  metrics = [],
  primary,
  period = "period",
  current = "current",
  previous = "previous",
  verdict,
  verdictTone = "info",
  children,
  chartTitle,
  maxSteps = 6,
  source = "",
  timeRange = "",
  stateKey = "",
  style,
}) {
  const data = Array.isArray(rows) ? rows : dataset ? useDataset(dataset) : [];
  const specs = metrics.map(metricSpec);
  const { totals, rows: grouped } = comparePeriods(data, { metrics: specs, by: dimension, period, current, previous });
  const lead = specs.find((metric) => metric.key === primary) || specs[0];
  const label = (metric) => metric.label || metric.key;
  const groupLabel = dimensionLabel || dimension || "Group";
  let chart = null;
  if (lead && grouped.length) {
    const format = lead.format || "number";
    const before = totals.previous[lead.key];
    const after = totals.current[lead.key];
    if (!lead.ratio && lead.agg === "sum" && Number.isFinite(before) && Number.isFinite(after)) {
      const moves = grouped
        .map((row) => ({ label: String(row[dimension]), value: (row[lead.key] || 0) - (row[`${lead.key}_previous`] || 0) }))
        .filter((step) => step.value !== 0)
        .sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
      const shown = moves.slice(0, maxSteps);
      const rest = moves.slice(maxSteps).reduce((sum, step) => sum + step.value, 0);
      if (rest) shown.push({ label: "Other", value: rest });
      chart = (
        <WaterfallChart
          title={chartTitle || `Why ${label(lead).toLowerCase()} moved from ${formatValue(before, format)} to ${formatValue(after, format)}`}
          start={{ label: "Previous", value: before }}
          steps={shown}
          end={{ label: "Current" }}
          format={format}
          goodDirection={lead.goodDirection || "up"}
          source={source}
          timeRange={timeRange}
        />
      );
    } else {
      const top = grouped.slice(0, 8);
      chart = (
        <BarChart
          title={chartTitle || `${label(lead)} by ${groupLabel.toLowerCase()}`}
          categories={top.map((row) => String(row[dimension]))}
          series={[
            { name: "Current", data: top.map((row) => row[lead.key] ?? 0), tone: "info" },
            { name: "Previous", data: top.map((row) => row[`${lead.key}_previous`] ?? 0), tone: "neutral" },
          ]}
          source={source}
          timeRange={timeRange}
        />
      );
    }
  }
  const changeKeys = specs.length <= 2 ? specs.map((metric) => metric.key) : [lead?.key].filter(Boolean);
  const columns = [
    { key: dimension, label: groupLabel },
    ...specs.flatMap((metric) => {
      const type = formatType(metric.format);
      const column = {
        key: metric.key,
        label: label(metric),
        type,
        ...(typeof metric.format === "object" ? { format: metric.format } : {}),
        ...(metric.ratio || metric.agg !== "sum" ? { total: Number.isFinite(totals.current[metric.key]) ? totals.current[metric.key] : "none" } : {}),
        placeholder: "N/A",
      };
      return changeKeys.includes(metric.key)
        ? [column, { key: `${metric.key}_change`, label: "vs prior", type: "change", current: metric.key, previous: `${metric.key}_previous`, goodDirection: metric.goodDirection || "up", total: "none" }]
        : [column];
    }),
  ];
  return (
    <Stack gap={20} style={style}>
      {verdict || children ? <Verdict title={verdict} tone={verdictTone}>{children}</Verdict> : null}
      <Grid columns={Math.min(4, Math.max(1, specs.length))} minColumnWidth={150} gap={12}>
        {specs.map((metric) => {
          const value = totals.current[metric.key];
          const prior = totals.previous[metric.key];
          return (
            <Stat
              key={metric.key}
              variant="tile"
              label={label(metric)}
              value={Number.isFinite(value) ? value : "N/A"}
              previous={Number.isFinite(prior) ? prior : undefined}
              format={metric.format || "number"}
              goodDirection={metric.goodDirection || "up"}
            />
          );
        })}
      </Grid>
      {chart}
      {grouped.length ? <Table columns={columns} rows={grouped} totals stateKey={stateKey} filterable={grouped.length > 25} /> : null}
      {source && !chart ? <Source>{timeRange ? `${source} · ${timeRange}` : source}</Source> : null}
    </Stack>
  );
}

/** Ordered plan or timeline. `status` marks done, current, and upcoming steps. */
export function Steps({ items = [], style }) {
  return (
    <ol className="outpost-steps" style={style}>
      {items.map((item, index) => (
        <li key={item.id || item.title || index} className={`is-${item.status || "upcoming"}`}>
          <span className="outpost-step-marker" aria-hidden="true">{item.status === "done" ? <svg width="10" height="10" viewBox="0 0 24 24" fill="none"><path d="M20 6 9 17l-5-5" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg> : index + 1}</span>
          <div>
            <div className="outpost-step-head"><strong>{item.title}</strong>{item.meta ? <span>{item.meta}</span> : null}</div>
            {item.detail ? <p>{item.detail}</p> : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Label and value pairs for facts that do not need a table. */
export function KeyValue({ items = [], columns = 2, style }) {
  return (
    <dl className="outpost-keyvalue" style={mergeStyle({ gridTemplateColumns: `repeat(${Math.max(1, Math.min(4, columns))}, minmax(0, 1fr))` }, style)}>
      {items.map((item) => (
        <div key={item.label}>
          <dt>{item.label}</dt>
          <dd>{item.value}{item.detail ? <small>{item.detail}</small> : null}</dd>
        </div>
      ))}
    </dl>
  );
}

const LEVEL_TONES = { high: "success", medium: "warning", low: "neutral" };
const EFFORT_TONES = { low: "success", medium: "warning", high: "danger" };

/** One recommended action with impact, effort, and owner. Add `prompt` to let the user hand it to the agent. */
export function Recommendation({ title, children, impact, effort, owner, prompt, actionLabel = "Ask Outpost to do this", style }) {
  return (
    <article className="outpost-recommendation" style={style}>
      <div className="outpost-recommendation-main">
        <strong>{title}</strong>
        {children ? <div>{children}</div> : null}
      </div>
      <div className="outpost-recommendation-meta">
        {impact ? <Pill size="sm" tone={LEVEL_TONES[impact] || "neutral"}>{`Impact ${impact}`}</Pill> : null}
        {effort ? <Pill size="sm" tone={EFFORT_TONES[effort] || "neutral"}>{`Effort ${effort}`}</Pill> : null}
        {owner ? <Pill size="sm">{owner}</Pill> : null}
        {prompt && canSendToAgent ? <AskButton prompt={prompt} variant="ghost">{actionLabel}</AskButton> : null}
      </div>
    </article>
  );
}

/** Impact vs effort style 2x2. Item `x` and `y` run from 0 to 1. */
export function Matrix2x2({ title, xLabel = "Effort", yLabel = "Impact", quadrants = [], items = [], source = "", style }) {
  const [active, setActive] = useState(null);
  return (
    <ChartFrame title={title} source={source} style={style}>
      <div className="outpost-matrix">
        <span className="outpost-matrix-y">{`${yLabel} →`}</span>
        <div className="outpost-matrix-plane">
          {[0, 1, 2, 3].map((index) => <div key={index} className="outpost-matrix-cell"><span>{quadrants[index]}</span></div>)}
          {items.map((item, index) => (
            <button
              type="button"
              key={item.label}
              className={classNames("outpost-matrix-dot", toneClass(item.tone, index), active === item.label && "is-active")}
              style={{ left: `${Math.max(4, Math.min(96, item.x * 100))}%`, top: `${Math.max(4, Math.min(96, (1 - item.y) * 100))}%` }}
              onMouseEnter={() => setActive(item.label)}
              onMouseLeave={() => setActive(null)}
              onFocus={() => setActive(item.label)}
              onBlur={() => setActive(null)}
            >
              <i aria-hidden="true" /><span>{item.label}</span>
            </button>
          ))}
        </div>
        <span />
        <span className="outpost-matrix-x">{`${xLabel} →`}</span>
      </div>
    </ChartFrame>
  );
}

/** Small source caption under a chart, table, or section. */
export function Source({ children, href, style }) {
  const dispatch = useCanvasAction();
  const link = safeHref(href);
  return (
    <p className="outpost-source" style={style}>
      <span>Source</span>
      {link ? <button type="button" onClick={() => dispatch({ type: "open-url", href: link })}>{children}</button> : children}
    </p>
  );
}

/** Numbered citation marker that opens its source. Pair with Sources. */
export function Cite({ n, href, label }) {
  const dispatch = useCanvasAction();
  const link = safeHref(href);
  return (
    <button type="button" className="outpost-cite" title={label || link} disabled={!link} onClick={() => link && dispatch({ type: "open-url", href: link })}>
      {n}
    </button>
  );
}

/** Numbered source list for the bottom of a report. */
export function Sources({ items = [], style }) {
  const dispatch = useCanvasAction();
  return (
    <ol className="outpost-sources" style={style}>
      {items.map((item, index) => {
        const link = safeHref(item.href);
        return (
          <li key={item.label || index}>
            <span>{item.n ?? index + 1}</span>
            {link ? <button type="button" onClick={() => dispatch({ type: "open-url", href: link })}>{item.label}</button> : <strong>{item.label}</strong>}
            {item.detail ? <small>{item.detail}</small> : null}
          </li>
        );
      })}
    </ol>
  );
}

/** Tab bar with content. Pass `stateKey` to remember the open tab. */
export function Tabs({ items = [], stateKey = "", defaultValue, style }) {
  const [value, setValue] = useCanvasState(stateKey ? `${stateKey}:tab` : "", defaultValue || items[0]?.id || "");
  const current = items.find((item) => item.id === value) || items[0];
  const listRef = useRef(null);
  const move = (event) => {
    if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    const index = items.findIndex((item) => item.id === current?.id);
    const next = items[(index + (event.key === "ArrowRight" ? 1 : -1) + items.length) % items.length];
    setValue(next.id);
    requestAnimationFrame(() => listRef.current?.querySelector(`[data-tab="${next.id}"]`)?.focus());
  };
  return (
    <div className="outpost-tabs" style={style}>
      <div className="outpost-tablist" role="tablist" ref={listRef} onKeyDown={move}>
        {items.map((item) => (
          <button
            type="button"
            role="tab"
            key={item.id}
            data-tab={item.id}
            aria-selected={item.id === current?.id}
            tabIndex={item.id === current?.id ? 0 : -1}
            className={item.id === current?.id ? "is-active" : ""}
            onClick={() => setValue(item.id)}
          >
            {item.label}
            {Number.isFinite(item.count) ? <span>{item.count}</span> : null}
          </button>
        ))}
      </div>
      <div className="outpost-tabpanel" role="tabpanel" key={current?.id}>{current?.content}</div>
    </div>
  );
}

/** Range input for what-if scenarios. The value is formatted with `format`. */
export function Slider({ label, value = 0, min = 0, max = 100, step = 1, format, onChange, onValueChange, marks = [], style }) {
  const percent = max > min ? (value - min) / (max - min) * 100 : 0;
  return (
    <label className="outpost-slider" style={style}>
      <span className="outpost-slider-head"><span>{label}</span><strong>{formatValue(value, format)}</strong></span>
      <input type="range" min={min} max={max} step={step} value={value} style={{ "--fill": `${percent}%` }} onChange={(event) => emitValue(onChange, onValueChange, Number(event.target.value))} />
      {marks.length ? <span className="outpost-slider-marks">{marks.map((mark) => <span key={mark}>{formatValue(mark, format)}</span>)}</span> : null}
    </label>
  );
}

function useSentFlag() {
  const [sent, setSent] = useState(false);
  useEffect(() => {
    if (!sent) return undefined;
    const timer = setTimeout(() => setSent(false), 2200);
    return () => clearTimeout(timer);
  }, [sent]);
  return [sent, setSent];
}

const SENT_ICON = <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M20 6 9 17l-5-5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>;

/** Button that sends a follow-up prompt to the agent in this chat. */
export function AskButton({ prompt, children = "Ask Outpost", variant = "secondary", style }) {
  const dispatch = useCanvasAction();
  const [sent, setSent] = useSentFlag();
  if (!canSendToAgent) return null;
  return (
    <button
      type="button"
      className={classNames("outpost-button", `is-${variant}`, "outpost-ask", sent && "is-sent")}
      disabled={sent}
      onClick={() => { if (dispatch({ type: "send", prompt }) !== false) setSent(true); }}
      style={style}
    >
      {sent ? SENT_ICON : <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>}
      {sent ? "Sent to Outpost" : children}
    </button>
  );
}

/** Copies text through the host clipboard and confirms. */
export function CopyButton({ text = "", label = "Copy", variant = "ghost", style }) {
  const dispatch = useCanvasAction();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), 1400);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button type="button" className={classNames("outpost-button", `is-${variant}`, "outpost-copy", copied && "is-copied")} onClick={() => { dispatch({ type: "copy", text }); setCopied(true); }} style={style}>
      {copied
        ? <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M20 6 9 17l-5-5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
        : <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2" stroke="currentColor" strokeWidth="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" stroke="currentColor" strokeWidth="2" /></svg>}
      {copied ? "Copied" : label}
    </button>
  );
}

/** Copyable deliverable: ad copy, keyword lists, email drafts. */
export function CopyBlock({ title, text = "", mono = false, style }) {
  return (
    <section className="outpost-copyblock" style={style}>
      <header><span>{title}</span><CopyButton text={text} /></header>
      <pre className={mono ? "is-mono" : ""}>{text}</pre>
    </section>
  );
}

/**
 * Checklist the user can approve and hand back to the agent. The prompt is sent
 * with the selected labels appended as a list.
 */
export function ApprovalList({ items = [], prompt = "Apply these", actionLabel = "Apply selected", stateKey = "", defaultSelected, style }) {
  const initial = defaultSelected || items.filter((item) => item.selected !== false).map((item) => item.id || item.label);
  const [selected, setSelected] = useCanvasState(stateKey ? `${stateKey}:selected` : "", initial);
  const dispatch = useCanvasAction();
  const chosen = new Set(selected);
  const toggle = (id) => setSelected((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  const allOn = items.length > 0 && items.every((item) => chosen.has(item.id || item.label));
  const picked = items.filter((item) => chosen.has(item.id || item.label));
  const [sent, setSent] = useSentFlag();
  return (
    <section className="outpost-approval" style={style}>
      <header>
        <label className="outpost-check"><input type="checkbox" checked={allOn} onChange={() => setSelected(allOn ? [] : items.map((item) => item.id || item.label))} /><span>{`${picked.length} of ${items.length} selected`}</span></label>
        <Row gap={6} style={{ width: "auto" }}>
          <CopyButton text={picked.map((item) => item.label).join("\n")} label="Copy" />
          {canSendToAgent ? <button
            type="button"
            className={classNames("outpost-button", "is-primary", sent && "is-sent")}
            disabled={!picked.length || sent}
            onClick={() => { if (dispatch({ type: "send", prompt: `${prompt}\n${picked.map((item) => `- ${item.label}`).join("\n")}` }) !== false) setSent(true); }}
          >
            {sent ? <>{SENT_ICON}Sent to Outpost</> : actionLabel}
          </button> : null}
        </Row>
      </header>
      <ul>
        {items.map((item, index) => {
          const id = item.id || item.label;
          return (
            <li key={id} className={chosen.has(id) ? "is-on" : ""}>
              <label>
                <input type="checkbox" checked={chosen.has(id)} onChange={() => toggle(id)} />
                <span className="outpost-approval-text"><strong>{item.label}</strong>{item.detail ? <small>{item.detail}</small> : null}</span>
                {item.meta ? <span className={classNames("outpost-approval-meta", item.tone && toneClass(item.tone, index))}>{item.meta}</span> : null}
              </label>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Process or dependency diagram laid out with computeDAGLayout. */
export function FlowDiagram({ nodes = [], edges = [], direction = "auto", nodeWidth = 150, nodeHeight = 52, title, source = "", style }) {
  const scrollRef = useRef(null);
  const [available, setAvailable] = useState(0);
  useEffect(() => {
    const element = scrollRef.current;
    if (!element || direction !== "auto") return undefined;
    const observer = new ResizeObserver(() => setAvailable(element.clientWidth));
    observer.observe(element);
    setAvailable(element.clientWidth);
    return () => observer.disconnect();
  }, [direction]);
  const options = (dir) => ({ nodes, edges, direction: dir, nodeWidth, nodeHeight, rankGap: dir === "horizontal" ? 56 : 44, nodeGap: 20, padding: 4 });
  const wide = computeDAGLayout(options("horizontal"));
  const resolved = direction === "auto" ? (available && wide.width > available ? "vertical" : "horizontal") : direction;
  const layout = resolved === "horizontal" ? wide : computeDAGLayout(options(resolved));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const [active, setActive] = useState(null);
  const related = (edge) => active && (edge.from === active || edge.to === active);
  return (
    <ChartFrame title={title} source={source} style={style}>
      <div className="outpost-flow-scroll" ref={scrollRef}>
        <div className="outpost-flow" style={{ width: layout.width, height: layout.height }}>
          <svg width={layout.width} height={layout.height} aria-hidden="true">
            <defs>
              <marker id="outpost-flow-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 8 4 0 8Z" fill={CHART_INK.tick} /></marker>
            </defs>
            {layout.edges.map((edge, index) => {
              const horizontal = layout.direction === "horizontal";
              const mid = horizontal ? (edge.sourceX + edge.targetX) / 2 : (edge.sourceY + edge.targetY) / 2;
              const path = horizontal
                ? `M${edge.sourceX} ${edge.sourceY} C${mid} ${edge.sourceY}, ${mid} ${edge.targetY}, ${edge.targetX - 2} ${edge.targetY}`
                : `M${edge.sourceX} ${edge.sourceY} C${edge.sourceX} ${mid}, ${edge.targetX} ${mid}, ${edge.targetX} ${edge.targetY - 2}`;
              const label = edges[index]?.label;
              return (
                <g key={`${edge.from}-${edge.to}`} className={classNames("outpost-flow-edge", related(edge) && "is-active", active && !related(edge) && "is-dimmed")}>
                  <path d={path} markerEnd="url(#outpost-flow-arrow)" />
                  {label ? <text x={(edge.sourceX + edge.targetX) / 2} y={(edge.sourceY + edge.targetY) / 2 - 5} textAnchor="middle">{label}</text> : null}
                </g>
              );
            })}
          </svg>
          {layout.nodes.map((node, index) => {
            const data = byId.get(node.id) || {};
            const isRelated = active && (active === node.id || layout.edges.some((edge) => (edge.from === active && edge.to === node.id) || (edge.to === active && edge.from === node.id)));
            return (
              <div
                key={node.id}
                className={classNames("outpost-flow-node", data.tone && toneClass(data.tone, index), active && !isRelated && "is-dimmed")}
                style={{ left: node.x, top: node.y, width: nodeWidth, height: nodeHeight }}
                onMouseEnter={() => setActive(node.id)}
                onMouseLeave={() => setActive(null)}
              >
                {data.tone ? <i aria-hidden="true" /> : null}
                <strong>{data.label || node.id}</strong>
                {data.detail ? <small>{data.detail}</small> : null}
              </div>
            );
          })}
        </div>
      </div>
    </ChartFrame>
  );
}

/** Steps through children one at a time, for read-aloud briefs and client calls. */
export function Slides({ children, title, stateKey = "", style }) {
  const slides = Children.toArray(children).filter(Boolean);
  const [index, setIndex] = useCanvasState(stateKey ? `${stateKey}:slide` : "", 0);
  const current = Math.max(0, Math.min(slides.length - 1, index));
  const go = (next) => setIndex(Math.max(0, Math.min(slides.length - 1, next)));
  return (
    <section
      className="outpost-slides"
      tabIndex={0}
      style={style}
      onKeyDown={(event) => {
        if (event.key === "ArrowRight" || event.key === " ") { event.preventDefault(); go(current + 1); }
        if (event.key === "ArrowLeft") { event.preventDefault(); go(current - 1); }
      }}
    >
      <header>
        <span>{title}</span>
        <div className="outpost-slides-dots" aria-hidden="true">{slides.map((_, dot) => <button type="button" tabIndex={-1} key={dot} className={dot === current ? "is-active" : ""} onClick={() => go(dot)} />)}</div>
        <span className="outpost-slides-count">{`${current + 1} / ${slides.length}`}</span>
      </header>
      <div className="outpost-slide" key={current}>{slides[current]}</div>
      <footer>
        <button type="button" className="outpost-button is-ghost" disabled={current === 0} onClick={() => go(current - 1)}>Previous</button>
        <button type="button" className="outpost-button is-secondary" disabled={current === slides.length - 1} onClick={() => go(current + 1)}>Next</button>
      </footer>
    </section>
  );
}

export function computeDAGLayout(nodesOrOptions = [], edges = [], extra = {}) {
  const options = Array.isArray(nodesOrOptions)
    ? {
      nodes: nodesOrOptions,
      edges,
      direction: extra.direction || "horizontal",
      nodeWidth: extra.nodeWidth || extra.columnWidth || 160,
      nodeHeight: extra.nodeHeight || 40,
      rankGap: extra.rankGap || (extra.columnWidth ? extra.columnWidth - 160 : 64),
      nodeGap: extra.nodeGap || (extra.rowHeight ? extra.rowHeight - 40 : 48),
      padding: extra.padding || 24,
    }
    : {
      direction: "vertical",
      nodeWidth: 160,
      nodeHeight: 40,
      rankGap: 64,
      nodeGap: 48,
      padding: 24,
      ...nodesOrOptions,
    };
  const nodes = options.nodes || [];
  const links = options.edges || [];
  const incoming = new Map(nodes.map((node) => [node.id, 0]));
  links.forEach((edge) => incoming.set(edge.to, (incoming.get(edge.to) || 0) + 1));
  const ranks = new Map(nodes.map((node) => [node.id, Number.isFinite(node.rank) ? node.rank : 0]));
  const queue = nodes.filter((node) => !incoming.get(node.id)).map((node) => node.id);
  while (queue.length) {
    const id = queue.shift();
    links.filter((edge) => edge.from === id).forEach((edge) => {
      ranks.set(edge.to, Math.max(ranks.get(edge.to) || 0, (ranks.get(id) || 0) + 1));
      incoming.set(edge.to, incoming.get(edge.to) - 1);
      if (!incoming.get(edge.to)) queue.push(edge.to);
    });
  }
  const seen = new Set();
  const stack = new Set();
  const back = new Set();
  const visit = (id) => {
    if (stack.has(id)) return;
    if (seen.has(id)) return;
    seen.add(id);
    stack.add(id);
    links.filter((edge) => edge.from === id).forEach((edge) => {
      if (stack.has(edge.to)) back.add(`${edge.from}->${edge.to}`);
      else visit(edge.to);
    });
    stack.delete(id);
  };
  nodes.forEach((node) => visit(node.id));
  const groups = new Map();
  nodes.forEach((node) => {
    const rank = ranks.get(node.id) || 0;
    const list = groups.get(rank) || [];
    list.push(node);
    groups.set(rank, list);
  });
  const vertical = options.direction !== "horizontal";
  const laidOut = [];
  [...groups.keys()].sort((a, b) => a - b).forEach((rank) => {
    (groups.get(rank) || []).forEach((node, order) => {
      const x = vertical
        ? options.padding + order * (options.nodeWidth + options.nodeGap)
        : options.padding + rank * (options.nodeWidth + options.rankGap);
      const y = vertical
        ? options.padding + rank * (options.nodeHeight + options.rankGap)
        : options.padding + order * (options.nodeHeight + options.nodeGap);
      laidOut.push({ id: node.id, x, y, rank, order });
    });
  });
  const byId = new Map(laidOut.map((node) => [node.id, node]));
  const rankBoxes = [...groups.keys()].sort((a, b) => a - b).map((rank) => {
    const members = laidOut.filter((node) => node.rank === rank);
    const xs = members.map((node) => node.x);
    const ys = members.map((node) => node.y);
    return {
      rank,
      x: Math.min(...xs),
      y: Math.min(...ys),
      width: Math.max(...xs) - Math.min(...xs) + options.nodeWidth,
      height: Math.max(...ys) - Math.min(...ys) + options.nodeHeight,
      nodeIds: members.map((node) => node.id),
    };
  });
  const laidEdges = links.map((edge) => {
    const fromNode = byId.get(edge.from);
    const toNode = byId.get(edge.to);
    const isBackEdge = back.has(`${edge.from}->${edge.to}`) || (ranks.get(edge.to) || 0) <= (ranks.get(edge.from) || 0);
    if (!fromNode || !toNode) return { from: edge.from, to: edge.to, sourceX: 0, sourceY: 0, targetX: 0, targetY: 0, isBackEdge: true, fromNode, toNode, backEdge: true };
    const sourceX = vertical ? fromNode.x + options.nodeWidth / 2 : fromNode.x + options.nodeWidth;
    const sourceY = vertical ? fromNode.y + options.nodeHeight : fromNode.y + options.nodeHeight / 2;
    const targetX = vertical ? toNode.x + options.nodeWidth / 2 : toNode.x;
    const targetY = vertical ? toNode.y : toNode.y + options.nodeHeight / 2;
    return { from: edge.from, to: edge.to, sourceX, sourceY, targetX, targetY, isBackEdge, fromNode, toNode, backEdge: isBackEdge };
  });
  return {
    nodes: laidOut,
    edges: laidEdges,
    ranks: rankBoxes,
    direction: vertical ? "vertical" : "horizontal",
    width: (laidOut.length ? Math.max(...laidOut.map((node) => node.x + options.nodeWidth)) : options.nodeWidth) + options.padding,
    height: (laidOut.length ? Math.max(...laidOut.map((node) => node.y + options.nodeHeight)) : options.nodeHeight) + options.padding,
  };
}

export const __OUTPOST_CANVAS_CSS = `
:root{
  --canvas-bg:#0c0c0c;
  --canvas-raised:#313131;
  --canvas-ink:#f0f0f0;
  --canvas-soft:#cecece;
  --canvas-muted:#adadad;
  --canvas-faint:#888888;
  --canvas-line:rgba(240,240,240,.18);
  --canvas-line-strong:rgba(240,240,240,.18);
  --canvas-fill:rgba(240,240,240,.08);
  --canvas-fill-soft:rgba(240,240,240,.04);
  --canvas-fill-faint:rgba(240,240,240,.04);
  --canvas-accent:#86aef6;
  --canvas-accent-hover:#9bbcf8;
  --canvas-on-accent:#19130a;
  --canvas-link:#86aef6;
  --canvas-info:#86aef6;
  --canvas-success:#55c7a2;
  --canvas-warning:#f2a337;
  --canvas-danger:#ef725f;
  --canvas-diff-add:#55c7a233;
  --canvas-diff-remove:#ef725f33;
  --canvas-sans:"Manrope Variable",ui-sans-serif,sans-serif;
  --canvas-mono:"JetBrains Mono Variable",ui-monospace,monospace;
  --canvas-radius-surface:11px;
  --canvas-radius-control:8px;
  font-family:var(--canvas-sans);
  font-size:13px;
  line-height:18px;
  font-synthesis:none;
  background:var(--canvas-bg);
  color:var(--canvas-ink);
}
*{box-sizing:border-box;scrollbar-color:var(--canvas-line-strong) transparent;scrollbar-width:thin}
*::-webkit-scrollbar{width:10px;height:10px}
*::-webkit-scrollbar-track{background:transparent}
*::-webkit-scrollbar-thumb{border:3px solid transparent;border-radius:10px;background:var(--canvas-line-strong);background-clip:content-box}
*::-webkit-scrollbar-thumb:hover{background-color:var(--canvas-muted)}
*::-webkit-scrollbar-corner{background:transparent}
html,body,#root,.outpost-canvas-root{margin:0;min-height:0}
:root[data-canvas-inline]{background:transparent}
[data-canvas-inline] .outpost-canvas-root{gap:12px;padding:0}
body{overflow:hidden;-webkit-font-smoothing:antialiased}
*:focus{outline:none}
*:focus-visible{outline:1px solid currentColor;outline-offset:2px}
.outpost-canvas-root{display:flex;flex-direction:column;gap:20px;width:100%;padding:0 0 8px;color:var(--canvas-ink)}
h1,h2,h3,p{margin:0}
h1{color:var(--canvas-ink);font-size:22px;line-height:1.15;font-weight:650;letter-spacing:-.03em}
h2{color:var(--canvas-ink);font-size:16px;line-height:1.25;font-weight:650;letter-spacing:-.02em}
h3{color:var(--canvas-ink);font-size:13px;line-height:18px;font-weight:650;letter-spacing:-.01em}
.outpost-stack{display:flex;min-width:0;width:100%;flex-direction:column}
/* Section rhythm: a block that opens with an H2 is a major section, so it gets room and a thin rule above it; an H3 inside a section gets room above it too. */
.outpost-stack>:not(:first-child):is(h2,:has(>h2:first-child),:has(>.outpost-stack:first-child>h2:first-child)){margin-top:16px;padding-top:24px;border-top:1px solid var(--canvas-line)}
.outpost-stack>h3:not(:first-child),.outpost-stack>:not(:first-child):has(>h3:first-child){margin-top:12px}
[data-canvas-inline] .outpost-stack>:not(:first-child):is(h2,:has(>h2:first-child),:has(>.outpost-stack:first-child>h2:first-child)){margin-top:8px;padding-top:16px}
.outpost-row{display:flex;min-width:0;width:100%}
.outpost-grid{display:grid;min-width:0;width:100%}
.outpost-divider{width:100%;margin:0;border:0;border-top:1px solid var(--canvas-line)}
.outpost-text.is-primary{color:var(--canvas-ink)}
.outpost-text.is-secondary{color:var(--canvas-soft)}
.outpost-text.is-tertiary,.outpost-muted{color:var(--canvas-muted)}
.outpost-text.is-quaternary{color:var(--canvas-faint)}
.outpost-small{font-size:11px;line-height:14px}
.outpost-text.is-italic{font-style:italic}
.outpost-text.is-truncate{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.outpost-text.is-truncate-start{direction:rtl;text-align:left}
.outpost-link{color:var(--canvas-link);text-decoration:underline;text-underline-offset:2px;text-decoration-color:#86aef680;cursor:pointer}
code{padding:1px 5px;border-radius:4px;background:var(--canvas-fill-faint);color:var(--canvas-ink);font-family:var(--canvas-mono);font-size:13px}
.outpost-card{min-width:0;overflow:clip;background:transparent;border:1px solid var(--canvas-line);border-radius:var(--canvas-radius-surface)}
.outpost-card.is-borderless{border:0;border-radius:0;background:transparent}
.outpost-card-header{display:flex;align-items:center;height:28px;padding:0;border-bottom:1px solid var(--canvas-line);background:transparent;color:var(--canvas-soft);font-size:13px;font-weight:650}
.outpost-card-header.is-toggle{width:100%;border:0;border-bottom:1px solid var(--canvas-line);background:transparent;color:inherit;font:inherit;font-size:13px;text-align:left;cursor:pointer}
.outpost-card-title{display:flex;align-items:center;gap:6px;min-width:0;flex:1 1 auto;height:100%;padding:0 10px;overflow:hidden}
.outpost-card-trailing{display:flex;align-items:center;flex-shrink:0;padding-right:10px;color:var(--canvas-muted);font-size:11px}
.outpost-chevron{display:block;flex-shrink:0;color:var(--canvas-faint)}
.outpost-card-body{padding:12px;color:var(--canvas-soft);font-size:13px;line-height:16px}
.outpost-stat{display:flex;flex-direction:column;align-items:flex-start;gap:3px;min-width:0;padding:2px 10px 2px 0}
.outpost-canvas-crash{padding:12px 14px;border:1px solid var(--canvas-danger);border-radius:var(--canvas-radius-surface);color:var(--canvas-danger);font-size:13px;line-height:18px}
.outpost-stat.is-tile{padding:12px 14px;border:1px solid var(--canvas-line);border-radius:var(--canvas-radius-surface);background:var(--canvas-fill-soft)}
.outpost-stat>strong{font-size:22px;line-height:1.15;font-weight:650;letter-spacing:-.03em;font-variant-numeric:tabular-nums;color:var(--tone,var(--canvas-ink))}
.outpost-stat>span{color:var(--canvas-muted);font-size:11px;line-height:14px;font-weight:500}
.outpost-stat>small{color:var(--canvas-faint);font-size:11px;line-height:14px;font-weight:500}
.outpost-pill{display:inline-flex;align-items:center;justify-content:center;gap:5px;min-height:24px;padding:0 9px;border:0;border-radius:999px;background:var(--canvas-fill-faint);color:var(--canvas-muted);font:inherit;font-size:11px;line-height:14px;font-weight:500;white-space:nowrap;user-select:none}
.outpost-pill.is-sm{min-height:0;padding:2px 6px;background:var(--canvas-fill-faint);font-size:11px;line-height:14px}
.outpost-pill:is(button){cursor:pointer}
.outpost-pill.is-selected{background:var(--canvas-fill);color:var(--canvas-ink);font-weight:650}
.outpost-callout{display:flex;align-items:flex-start;gap:10px;width:100%;padding:10px 12px;border:1px solid var(--canvas-line);border-radius:var(--canvas-radius-surface);background:var(--canvas-fill-faint);color:var(--canvas-soft);font-size:13px;line-height:18px}
.outpost-callout-icon{display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;height:18px;width:14px;color:var(--tone,var(--canvas-info))}
.outpost-callout>div{display:flex;min-width:0;flex:1;flex-direction:column;gap:3px}
.outpost-callout strong{color:var(--canvas-ink);font-weight:650}
.outpost-button,.outpost-icon-button{display:inline-flex;align-items:center;justify-content:center;height:28px;padding:0 10px;border:1px solid transparent;border-radius:var(--canvas-radius-control);background:var(--canvas-fill);color:var(--canvas-ink);font:inherit;font-size:13px;line-height:16px;font-weight:650;white-space:nowrap;width:auto;cursor:pointer;user-select:none}
.outpost-button.is-primary{background:var(--canvas-ink);border-color:var(--canvas-ink);color:var(--canvas-bg)}
.outpost-button.is-secondary{background:var(--canvas-fill);border-color:var(--canvas-line);color:var(--canvas-ink)}
.outpost-button.is-ghost{background:transparent;border-color:transparent;color:var(--canvas-soft)}
.outpost-button:disabled,.outpost-icon-button:disabled{opacity:.5;cursor:not-allowed}
.outpost-icon-button{width:28px;padding:0}
.outpost-collapsible{display:flex;flex-direction:column;min-width:0;width:100%}
.outpost-collapsible>button{display:flex;width:100%;align-items:center;justify-content:space-between;gap:8px;margin:0;padding:8px 0;border:0;background:transparent;color:var(--canvas-ink);font:inherit;text-align:left;cursor:pointer}
.outpost-collapsible-lead{display:inline-flex;min-width:0;align-items:center;gap:8px}
.outpost-collapsible-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:650}
.outpost-collapsible-count,.outpost-collapsible-trailing{flex-shrink:0;color:var(--canvas-muted);font-variant-numeric:tabular-nums}
.outpost-collapsible>div{min-width:0;padding:0 0 8px 20px}
.outpost-todos{display:flex;flex-direction:column;gap:10px;margin:0;padding:0;list-style:none;width:100%}
.outpost-todos li,.outpost-todos button{display:grid;grid-template-columns:14px 1fr;gap:8px;align-items:start;width:100%;padding:0;border:0;background:transparent;color:var(--canvas-ink);font:inherit;font-size:13px;line-height:18px;text-align:left}
.outpost-todos button{cursor:pointer}
.outpost-todos li>span:first-child,.outpost-todos button>span:first-child{display:grid;width:14px;height:14px;place-items:center;color:var(--canvas-soft)}
.outpost-todos li.is-done,.outpost-todos li.is-cancelled{color:var(--canvas-muted);text-decoration:line-through}
.outpost-todos li.is-dimmed{opacity:.55}
.outpost-usage{display:flex;flex-direction:column;gap:6px;width:100%;min-width:0}
.outpost-usage>div:first-child{display:flex;align-items:baseline;justify-content:space-between;gap:12px;color:var(--canvas-muted);font-size:11px;line-height:14px;font-weight:500;font-variant-numeric:tabular-nums}
.outpost-usage>div:first-child strong{color:var(--canvas-soft);font-weight:650}
.outpost-usage>div[role=progressbar],.outpost-usage-track{display:flex;min-width:0;height:5px;gap:1px;overflow:hidden;border-radius:99px;background:var(--canvas-fill)}
.outpost-usage>div[role=progressbar]>span,.outpost-usage-track>span{display:block;height:100%;min-width:4px;border-radius:99px;background:var(--tone,var(--canvas-soft));flex:1 1 0}
.outpost-barlist{display:flex;flex-direction:column;gap:10px;margin:0;padding:0;list-style:none;width:100%}
.outpost-barlist li{display:grid;gap:5px}
.outpost-barlist li>div{display:flex;align-items:baseline;justify-content:space-between;gap:12px}
.outpost-barlist span{color:var(--canvas-soft);font-size:13px;line-height:18px}
.outpost-barlist strong{color:var(--canvas-ink);font-size:13px;font-weight:650;font-variant-numeric:tabular-nums}
.outpost-barlist i{display:block;height:8px;border-radius:99px;background:var(--canvas-fill);overflow:hidden}
.outpost-barlist b{display:block;height:100%;border-radius:99px;background:var(--tone,var(--canvas-soft))}
.outpost-tracker{display:flex;gap:3px;width:100%;min-width:0}
.outpost-tracker>span{flex:1 1 0;min-width:4px;height:10px;border-radius:2px;background:var(--tone,var(--canvas-fill))}
.outpost-spark{width:100%;min-width:0}
.outpost-swatch{display:inline-flex;align-items:center;gap:8px;color:var(--canvas-soft);font-size:13px}
.outpost-swatch>span{width:16px;height:16px;border-radius:4px;flex-shrink:0}
.outpost-field{display:grid;gap:6px;color:var(--canvas-muted);font-size:11px;font-weight:500}
.outpost-field :is(input,textarea,select){width:100%;height:32px;min-height:32px;padding:4px 10px;border:1px solid var(--canvas-line-strong);border-radius:10px;outline:0;background:var(--canvas-bg);color:var(--canvas-ink);font:inherit;font-size:13px;line-height:18px}
.outpost-field textarea{height:auto;resize:none}
.outpost-check,.outpost-toggle{display:inline-flex;align-items:center;gap:8px;color:var(--canvas-ink);font-size:13px;line-height:18px;cursor:pointer;user-select:none}
.outpost-check input{accent-color:var(--canvas-ink)}
.outpost-toggle>input{position:absolute;opacity:0;pointer-events:none}
.outpost-toggle>span:last-child{width:26px;height:16px;padding:2px;border-radius:999px;background:var(--canvas-fill);transition:background 150ms ease}
.outpost-toggle>span:last-child>i{display:block;width:12px;height:12px;border-radius:50%;background:#fff;transition:transform 150ms ease}
.outpost-toggle>input:checked+span{background:#6e6f6c}
.outpost-toggle>input:checked+span>i{transform:translateX(10px)}
.outpost-table-wrap{width:100%;min-width:0;overflow:auto}
.outpost-table-wrap.is-framed{border:1px solid var(--canvas-line);border-radius:var(--canvas-radius-surface);background:transparent}
.outpost-table-wrap table{width:100%;min-width:100%;border-collapse:collapse;font-size:13px;line-height:16px;color:var(--canvas-ink)}
.outpost-table-wrap caption{padding:0 0 8px;color:var(--canvas-muted);text-align:left;font-size:11px}
.outpost-table-wrap th,.outpost-table-wrap td{padding:8px 10px 8px 0;vertical-align:top}
.outpost-table-wrap.is-framed th,.outpost-table-wrap.is-framed td{padding:8px 12px}
.outpost-table-wrap th{border-bottom:1px solid var(--canvas-line-strong);background:transparent;color:var(--canvas-muted);font-weight:650;white-space:nowrap}
.outpost-table-wrap.is-sticky th{position:sticky;top:0;z-index:2;background:var(--canvas-bg)}
.outpost-table-wrap th button{display:inline-flex;gap:4px;padding:0;border:0;background:transparent;color:inherit;font:inherit;font-weight:inherit;cursor:pointer}
.outpost-table-wrap td{border-bottom:1px solid var(--canvas-line);color:var(--canvas-soft)}
.outpost-table-wrap tr:last-child td{border-bottom:0}
.outpost-table-wrap .is-striped tbody tr:nth-child(even){background:var(--canvas-fill-faint)}
.outpost-row-dot{display:inline-block;width:6px;height:6px;margin:5px 6px 0 0;border-radius:50%;background:var(--tone,var(--canvas-muted));vertical-align:top}
.outpost-table-empty{color:var(--canvas-muted);text-align:left}
.outpost-table-meter{display:grid;justify-items:end;gap:3px}
.outpost-table-meter>i{display:block;width:70px;height:5px;border-radius:99px;background:var(--canvas-fill);overflow:hidden}
.outpost-table-meter b{display:block;height:100%;background:var(--canvas-soft)}
.outpost-markdown{display:flex;flex-direction:column;gap:10px;color:var(--canvas-soft);font-size:13px;line-height:1.5}
.outpost-markdown h1,.outpost-markdown h2,.outpost-markdown h3{color:var(--canvas-ink)}
.outpost-markdown-list{margin:0;padding-left:18px;color:var(--canvas-soft)}
.outpost-markdown-code{margin:0;padding:10px 12px;overflow:auto;border:1px solid var(--canvas-line);border-radius:var(--canvas-radius-surface);background:transparent;font-family:var(--canvas-mono);font-size:13px}
.outpost-chart{display:grid;gap:8px;margin:0;min-width:0}
.outpost-chart>figcaption{display:flex;align-items:baseline;justify-content:space-between;gap:12px}
.outpost-chart>figcaption>strong{font-size:16px;line-height:1.25;font-weight:650;letter-spacing:-.02em;color:var(--canvas-ink)}
.outpost-chart>figcaption>span,.outpost-chart>small,.outpost-chart-x-label{color:var(--canvas-muted);font-size:11px;line-height:14px}
.outpost-chart-x-label{text-align:center}
.outpost-chart-stage{position:relative;min-width:0;width:100%;min-height:160px}
.outpost-chart .recharts-cartesian-axis-tick-value{fill:var(--canvas-muted)}
.outpost-chart .recharts-tooltip-wrapper,.outpost-pie-stage .recharts-tooltip-wrapper{outline:none;z-index:2;transition:none}
.outpost-chart svg{display:block;width:100%;height:auto;overflow:visible}
.outpost-chart svg text{fill:var(--canvas-muted);font-family:inherit;font-size:11px}
.outpost-chart .axis{stroke:var(--canvas-line);stroke-width:1}
.outpost-chart .grid-line{stroke:var(--canvas-line);stroke-width:1}
.outpost-chart .series-line{fill:none;stroke:var(--tone);stroke-width:2;stroke-linejoin:round;stroke-linecap:round}
.outpost-chart .series-dot{fill:var(--tone)}
.outpost-chart .area{fill:var(--tone);opacity:.16}
.outpost-chart .bar,.outpost-chart .pie-slice{fill:var(--tone)}
.outpost-chart .reference-line{stroke:var(--tone,var(--canvas-muted));stroke-width:1;stroke-dasharray:3 3}
.outpost-chart .hover-guide{stroke:var(--canvas-muted);stroke-width:1;pointer-events:none}
.outpost-chart>ul{display:flex;flex-wrap:wrap;gap:6px 12px;margin:0;padding:0;list-style:none;color:var(--canvas-soft);font-size:11px}
.outpost-chart>ul li,.outpost-chart-tooltip span{display:inline-flex;align-items:center;gap:6px}
.outpost-chart>ul i,.outpost-chart-tooltip i,.outpost-pie-legend i{width:8px;height:8px;background:var(--tone);border-radius:2px}
.outpost-chart-tooltip{position:absolute;top:8px;right:8px;display:grid;gap:2px;max-width:70%;padding:7px 9px;border:0;border-radius:var(--canvas-radius-control);background:var(--canvas-raised);color:var(--canvas-soft);font-size:11px;pointer-events:none}
.outpost-chart-tooltip.is-static{position:static;max-width:none}
.outpost-pie-layout{display:grid;grid-template-columns:minmax(140px,200px) minmax(130px,1fr);gap:16px;align-items:center}
.outpost-pie-stage{position:relative;justify-self:center}
.outpost-pie-total{position:absolute;inset:0;display:grid;place-items:center;color:var(--canvas-ink);font-size:16px;font-weight:650;letter-spacing:-.02em;pointer-events:none}
.outpost-pie-legend{display:grid;gap:2px}
.outpost-pie-legend>div{display:grid;grid-template-columns:8px 1fr auto;align-items:center;gap:8px;width:100%;padding:4px 0;color:var(--canvas-soft);font-size:13px}
.outpost-pie-legend strong{color:var(--canvas-ink);font-weight:650;font-variant-numeric:tabular-nums}
.pie-slice{opacity:.88}
.pie-slice.is-hovered{opacity:1}
.outpost-diff{display:grid;margin:0;padding:2px 0;overflow:auto;background:transparent;color:var(--canvas-ink);font:12px/20px var(--canvas-mono);tab-size:4}
.outpost-diff span{display:flex;min-width:100%;min-height:20px;white-space:pre}
.outpost-diff.has-strip span.is-add{box-shadow:inset 3px 0 #55c7a28f;background:var(--canvas-diff-add)}
.outpost-diff.has-strip span.is-remove{box-shadow:inset 3px 0 #ef725f8f;background:var(--canvas-diff-remove)}
.outpost-diff .is-add{background:var(--canvas-diff-add)}
.outpost-diff .is-remove{background:var(--canvas-diff-remove)}
.outpost-diff-num{min-width:4ch;padding:0 4px 0 4px;color:var(--canvas-muted);text-align:right;font-size:11px;font-variant-numeric:tabular-nums}
.outpost-diff-num.is-added{color:#55c7a2}
.outpost-diff-num.is-removed{color:#ef725f}
.outpost-diff code{padding:0 8px 0 8px;background:transparent;color:var(--canvas-ink);font:inherit}
.outpost-diff-stats{display:inline-flex;align-items:center;gap:2px;flex-shrink:0;font-size:13px;line-height:16px;font-variant-numeric:tabular-nums}
.outpost-diff-stats .is-add{color:#55c7a2}
.outpost-diff-stats .is-remove{color:#ef725f}
.outpost-tok{font-style:normal;color:var(--canvas-link)}
.outpost-tone-neutral{--tone:#adadad}
.outpost-tone-info{--tone:#86aef6}
.outpost-tone-success{--tone:#55c7a2}
.outpost-tone-warning{--tone:#f2a337}
.outpost-tone-danger{--tone:#ef725f}
.outpost-tone-gray{--tone:#adadad}
.outpost-tone-purple{--tone:#9386F2}
.outpost-tone-green{--tone:#55c7a2}
.outpost-tone-yellow{--tone:#f2a337}
.outpost-tone-cyan{--tone:#81A1C1}
.outpost-tone-pink{--tone:#B48EAD}
.outpost-tone-blue{--tone:#86aef6}
.outpost-tone-orange{--tone:#f2a337}
.outpost-tone-red{--tone:#ef725f}
.outpost-series-0{--tone:#86aef6}
.outpost-series-1{--tone:#55c7a2}
.outpost-series-2{--tone:#f2a337}
.outpost-series-3{--tone:#9386F2}
.outpost-series-4{--tone:#81A1C1}
.outpost-series-5{--tone:#B48EAD}
.outpost-series-6{--tone:#5A6CC0F0}
.outpost-series-7{--tone:#ef725f}
.outpost-series-8{--tone:#E8C030E0}
.outpost-series-9{--tone:#2A9A8AE0}
.outpost-series-10{--tone:#AA98D8E0}
.outpost-series-11{--tone:#adadad}
:root[data-canvas-theme=light]{
  --canvas-bg:#ffffff;
  --canvas-raised:#f1f1f1;
  --canvas-ink:#161616;
  --canvas-soft:#3b3b3b;
  --canvas-muted:#696969;
  --canvas-faint:#8e8e8e;
  --canvas-line:rgba(22,22,22,.12);
  --canvas-line-strong:rgba(22,22,22,.16);
  --canvas-fill:rgba(22,22,22,.06);
  --canvas-fill-soft:rgba(22,22,22,.035);
  --canvas-fill-faint:rgba(22,22,22,.035);
  --canvas-accent:#2f63c9;
  --canvas-accent-hover:#2754ad;
  --canvas-on-accent:#ffffff;
  --canvas-link:#2f63c9;
  --canvas-info:#2f63c9;
  --canvas-success:#1f9a73;
  --canvas-warning:#b8730c;
  --canvas-danger:#d24a36;
  --canvas-diff-add:#1f9a7326;
  --canvas-diff-remove:#d24a3626;
}
:root[data-canvas-theme=light] .outpost-tone-neutral,:root[data-canvas-theme=light] .outpost-tone-gray,:root[data-canvas-theme=light] .outpost-series-11{--tone:#696969}
:root[data-canvas-theme=light] .outpost-tone-info,:root[data-canvas-theme=light] .outpost-tone-blue,:root[data-canvas-theme=light] .outpost-series-0{--tone:#2f63c9}
:root[data-canvas-theme=light] .outpost-tone-success,:root[data-canvas-theme=light] .outpost-tone-green,:root[data-canvas-theme=light] .outpost-series-1{--tone:#1f9a73}
:root[data-canvas-theme=light] .outpost-tone-warning,:root[data-canvas-theme=light] .outpost-tone-yellow{--tone:#b8730c}
:root[data-canvas-theme=light] .outpost-tone-orange,:root[data-canvas-theme=light] .outpost-series-2{--tone:#c9700e}
:root[data-canvas-theme=light] .outpost-tone-danger,:root[data-canvas-theme=light] .outpost-tone-red,:root[data-canvas-theme=light] .outpost-series-7{--tone:#d24a36}
:root[data-canvas-theme=light] .outpost-tone-purple,:root[data-canvas-theme=light] .outpost-series-3{--tone:#6a5ad6}
:root[data-canvas-theme=light] .outpost-tone-cyan,:root[data-canvas-theme=light] .outpost-series-4{--tone:#4f7aa0}
:root[data-canvas-theme=light] .outpost-tone-pink,:root[data-canvas-theme=light] .outpost-series-5{--tone:#9a5f8f}
:root[data-canvas-theme=light] .outpost-toggle>span:last-child>i{background:#fff;box-shadow:0 0 0 1px rgba(22,22,22,.12)}
:root[data-canvas-theme=light] .outpost-toggle>input:checked+span{background:#161616}
.outpost-stat-compare{display:inline-flex;flex-wrap:wrap;align-items:baseline;gap:2px 6px;margin-top:1px}
.outpost-stat-compare>small{color:var(--canvas-faint);font-size:11px;line-height:14px;font-weight:500;font-variant-numeric:tabular-nums}
.outpost-stat .outpost-sparkline{width:100%;max-width:140px}
.outpost-delta{display:inline-flex;align-items:center;gap:3px;color:var(--tone,var(--canvas-muted));font-size:11px;line-height:14px;font-weight:650;font-variant-numeric:tabular-nums;white-space:nowrap}
.outpost-delta>small{color:var(--canvas-faint);font-weight:500}
.outpost-sparkline{display:block;overflow:visible}
.outpost-table-block{display:flex;flex-direction:column;gap:8px;width:100%;min-width:0}
.outpost-table-tools{display:flex;align-items:center;gap:10px}
.outpost-table-tools input{width:220px;max-width:100%;height:28px;padding:0 10px;border:1px solid var(--canvas-line-strong);border-radius:var(--canvas-radius-control);background:var(--canvas-bg);color:var(--canvas-ink);font:inherit;font-size:13px;outline:0}
.outpost-table-tools input:focus{border-color:var(--canvas-muted)}
.outpost-table-tools span{color:var(--canvas-muted);font-size:11px;font-variant-numeric:tabular-nums}
.outpost-table-wrap td{font-variant-numeric:tabular-nums;transition:background 120ms ease}
.outpost-table-wrap tr.is-interactive{cursor:pointer}
.outpost-table-wrap:not(.has-details) tr.is-highlighted>td{background:var(--canvas-fill-soft)}
.outpost-table-wrap tr.is-highlighted>td:first-child{color:var(--canvas-ink)}
.outpost-table-wrap.has-details{--table-inset:16px;container-type:inline-size}
.outpost-table-wrap.has-details th,.outpost-table-wrap.has-details td{padding:14px 12px}
.outpost-table-wrap.has-details th{padding-top:0;padding-bottom:0}
.outpost-table-wrap.has-details th>button{min-height:44px}
.outpost-table-wrap.has-details th:first-child,.outpost-table-wrap.has-details td:first-child{padding-left:var(--table-inset)}
.outpost-table-wrap.has-details th:last-child,.outpost-table-wrap.has-details td:last-child{padding-right:var(--table-inset)}
.outpost-table-wrap.has-details .outpost-table-disclosure-cell{width:calc(44px + var(--table-inset));padding:0 var(--table-inset) 0 0}
.outpost-table-disclosure{display:inline-flex;align-items:center;justify-content:center;width:44px;height:44px;padding:0;border:0;border-radius:var(--canvas-radius-control);background:transparent;color:var(--canvas-muted);cursor:pointer}
.outpost-table-disclosure:is(:hover,:focus-visible),.outpost-table-disclosure[aria-expanded=true]{color:var(--canvas-ink)}
.outpost-table-disclosure:hover{background:var(--canvas-fill-faint)}
.outpost-table-disclosure:focus-visible{outline-offset:-3px}
.outpost-table-wrap.has-details .outpost-table-value{opacity:.8;transition:opacity 150ms ease-out}
.outpost-table-wrap.has-details tr:is(:hover,:focus-within) .outpost-table-value,.outpost-table-wrap.has-details tr.is-highlighted .outpost-table-value{opacity:1}
.outpost-table-wrap tr.is-open>td{border-bottom:0}
.outpost-table-wrap .outpost-row-detail>td{padding:0 var(--table-inset,16px) 16px;background:transparent;color:var(--canvas-soft)}
.outpost-table-wrap .is-striped .outpost-row-detail{background:transparent}
.outpost-row-note{position:sticky;left:var(--table-inset,16px);width:min(100%,calc(100cqi - 2 * var(--table-inset,16px)));min-width:0;padding:20px 24px;border-radius:var(--canvas-radius-control);background:var(--canvas-fill-faint);color:var(--canvas-soft);line-height:1.7;overflow-wrap:anywhere}
.outpost-row-note>.outpost-text,.outpost-row-note>p{max-width:64ch;line-height:inherit}
@container (max-width:500px){.outpost-table-wrap.has-details th:first-child,.outpost-table-wrap.has-details td:first-child{padding-left:12px}.outpost-table-wrap.has-details th:last-child,.outpost-table-wrap.has-details td:last-child{padding-right:12px}.outpost-table-wrap .outpost-row-detail>td{padding-right:12px;padding-left:12px}.outpost-row-note{left:12px;width:min(100%,calc(100cqi - 24px));padding:16px}}
@media (prefers-reduced-motion:reduce){.outpost-table-wrap.has-details .outpost-table-value{transition:none}}
.outpost-row-group>td{padding-top:14px !important;color:var(--canvas-ink) !important;font-weight:650;border-bottom-color:var(--canvas-line-strong) !important}
.outpost-row-group>td small{margin-left:6px;color:var(--canvas-faint);font-weight:500}
.outpost-table-wrap tfoot td{padding:9px 10px 2px 0;border-top:1px solid var(--canvas-line-strong);color:var(--canvas-ink);font-weight:650;font-variant-numeric:tabular-nums}
.outpost-table-wrap.is-framed tfoot td{padding:9px 12px}
.outpost-barlist li{transition:opacity 140ms ease}
.outpost-barlist li.is-dimmed{opacity:.35}
.outpost-funnel{display:flex;flex-direction:column;gap:12px;margin:0;padding:0;list-style:none}
.outpost-funnel li{display:grid;gap:5px}
.outpost-funnel-label{display:flex;justify-content:space-between;gap:12px;color:var(--canvas-soft)}
.outpost-funnel-label strong{color:var(--canvas-ink);font-weight:650;font-variant-numeric:tabular-nums}
.outpost-funnel-track{height:14px;border-radius:4px;background:var(--canvas-fill-faint);overflow:hidden}
.outpost-funnel-track b{display:block;height:100%;border-radius:4px;background:var(--tone);opacity:calc(1 - var(--i) * .14);transform-origin:left;animation:outpost-grow 620ms cubic-bezier(.2,.7,.2,1) both;animation-delay:calc(var(--i) * 70ms)}
.outpost-funnel small{color:var(--canvas-muted);font-size:11px;line-height:14px;font-variant-numeric:tabular-nums}
.outpost-funnel-total small{display:block;margin-top:2px;color:var(--canvas-faint);font-weight:500}
.outpost-funnel-total{margin-top:2px;padding-top:10px;border-top:1px solid var(--canvas-line);color:var(--canvas-ink);font-weight:650;font-variant-numeric:tabular-nums}
@keyframes outpost-grow{from{transform:scaleX(0)}to{transform:scaleX(1)}}
@keyframes outpost-rise{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
.outpost-quadrant-label{position:absolute;z-index:1;padding:2px 6px;border-radius:4px;background:var(--canvas-fill-faint);color:var(--canvas-muted);font-size:11px;line-height:14px;pointer-events:none}
.outpost-quadrant-label.is-tl{top:14px;left:56px}
.outpost-quadrant-label.is-tr{top:14px;right:20px}
.outpost-quadrant-label.is-bl{bottom:36px;left:56px}
.outpost-quadrant-label.is-br{bottom:36px;right:20px}
.outpost-heatmap{display:grid;gap:3px;align-items:center}
.outpost-heatmap>i{display:block;aspect-ratio:1.5;min-height:12px;border-radius:3px;transition:outline-color 100ms ease;outline:1px solid transparent;outline-offset:1px}
.outpost-heatmap>i.is-active{outline-color:var(--canvas-ink)}
.outpost-heatmap-col{color:var(--canvas-muted);font-size:11px;line-height:14px;text-align:center;white-space:nowrap}
.outpost-heatmap-row{padding-right:8px;color:var(--canvas-muted);font-size:11px;line-height:14px;white-space:nowrap}
.outpost-heatmap-foot{display:flex;justify-content:space-between;align-items:center;gap:12px;color:var(--canvas-soft);font-size:11px;font-variant-numeric:tabular-nums}
.outpost-heatmap-scale{display:inline-flex;align-items:center;gap:3px;color:var(--canvas-muted)}
.outpost-heatmap-scale i{width:12px;height:8px;border-radius:2px}
.outpost-target{display:grid;gap:7px;width:100%;min-width:0}
.outpost-target-head{display:flex;justify-content:space-between;align-items:baseline;gap:12px;color:var(--canvas-soft)}
.outpost-target-head strong{color:var(--canvas-ink);font-size:16px;font-weight:650;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.outpost-target-head small{color:var(--canvas-muted);font-size:11px;font-weight:500;letter-spacing:0}
.outpost-target-track{position:relative;height:8px;border-radius:99px;background:var(--canvas-fill)}
.outpost-target-track>b{display:block;height:100%;border-radius:99px;background:var(--tone,var(--canvas-info));transform-origin:left;animation:outpost-grow 700ms cubic-bezier(.2,.7,.2,1) both}
.outpost-target-pace{position:absolute;top:-4px;bottom:-4px;width:2px;margin-left:-1px;border-radius:2px;background:var(--canvas-ink)}
.outpost-target-foot{display:flex;justify-content:space-between;gap:12px;color:var(--canvas-muted);font-size:11px;line-height:14px}
.outpost-target-status{color:var(--tone,var(--canvas-muted));font-weight:650}
.outpost-verdict{display:grid;gap:6px;padding:2px 0 4px}
.outpost-verdict-label{display:inline-flex;align-items:center;gap:7px;color:var(--canvas-muted);font-size:11px;line-height:14px;font-weight:650;letter-spacing:.06em;text-transform:uppercase}
.outpost-verdict-label i{width:7px;height:7px;border-radius:50%;background:var(--tone)}
.outpost-verdict-title{color:var(--canvas-ink);font-size:18px;line-height:1.35;font-weight:650;letter-spacing:-.02em;text-wrap:pretty}
.outpost-verdict-body{color:var(--canvas-soft);font-size:13px;line-height:1.55;text-wrap:pretty}
.outpost-steps{display:flex;flex-direction:column;margin:0;padding:0;list-style:none}
.outpost-steps li{position:relative;display:grid;grid-template-columns:22px 1fr;gap:12px;padding-bottom:16px}
.outpost-steps li:last-child{padding-bottom:0}
.outpost-steps li:not(:last-child)::before{content:"";position:absolute;top:24px;bottom:2px;left:10.5px;width:1px;background:var(--canvas-line)}
.outpost-step-marker{display:grid;width:22px;height:22px;place-items:center;border:1px solid var(--canvas-line-strong);border-radius:50%;color:var(--canvas-muted);font-size:11px;font-weight:650;font-variant-numeric:tabular-nums}
.outpost-steps li.is-done .outpost-step-marker{border-color:transparent;background:var(--canvas-fill);color:var(--canvas-success)}
.outpost-steps li.is-current .outpost-step-marker{border-color:var(--canvas-ink);background:var(--canvas-ink);color:var(--canvas-bg)}
.outpost-step-head{display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding-top:2px}
.outpost-step-head strong{color:var(--canvas-ink);font-weight:650}
.outpost-step-head span{flex-shrink:0;color:var(--canvas-muted);font-size:11px}
.outpost-steps p{margin-top:3px;color:var(--canvas-soft);line-height:18px}
.outpost-steps li.is-upcoming .outpost-step-head strong{color:var(--canvas-soft)}
.outpost-keyvalue{display:grid;gap:14px 20px;margin:0}
.outpost-keyvalue>div{min-width:0}
.outpost-keyvalue dt{color:var(--canvas-muted);font-size:11px;line-height:14px;font-weight:500}
.outpost-keyvalue dd{display:grid;gap:1px;margin:3px 0 0;color:var(--canvas-ink);font-weight:650;font-variant-numeric:tabular-nums}
.outpost-keyvalue dd small{color:var(--canvas-muted);font-size:11px;font-weight:500}
.outpost-recommendation{display:grid;gap:10px;padding:12px 0;border-bottom:1px solid var(--canvas-line)}
.outpost-recommendation:last-child{border-bottom:0}
.outpost-recommendation-main{display:grid;gap:4px}
.outpost-recommendation-main strong{color:var(--canvas-ink);font-weight:650}
.outpost-recommendation-main>div{color:var(--canvas-soft);line-height:18px}
.outpost-recommendation-meta{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.outpost-recommendation-meta .outpost-pill{color:var(--tone,var(--canvas-muted))}
.outpost-recommendation-meta .outpost-ask{margin-left:auto}
.outpost-matrix{display:grid;grid-template-columns:18px 1fr;grid-template-rows:auto 16px;gap:4px}
.outpost-matrix-y{writing-mode:vertical-rl;transform:rotate(180deg);color:var(--canvas-muted);font-size:11px;text-align:center}
.outpost-matrix-x{color:var(--canvas-muted);font-size:11px;text-align:center}
.outpost-matrix-plane{position:relative;display:grid;grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr;min-height:260px;border:1px solid var(--canvas-line);border-radius:var(--canvas-radius-surface);overflow:hidden}
.outpost-matrix-cell{padding:8px 10px;border-right:1px solid var(--canvas-line);border-bottom:1px solid var(--canvas-line)}
.outpost-matrix-cell:nth-child(2n){border-right:0}
.outpost-matrix-cell:nth-child(n+3){border-bottom:0}
.outpost-matrix-cell:nth-child(2){background:var(--canvas-fill-faint)}
.outpost-matrix-cell span{color:var(--canvas-faint);font-size:11px;font-weight:650;letter-spacing:.04em;text-transform:uppercase}
.outpost-matrix-dot{position:absolute;display:inline-flex;align-items:center;gap:6px;padding:0;border:0;background:transparent;color:var(--canvas-soft);font:inherit;font-size:11px;line-height:14px;transform:translate(-5px,-50%);cursor:default;white-space:nowrap}
.outpost-matrix-dot i{width:10px;height:10px;border-radius:50%;background:var(--tone);box-shadow:0 0 0 3px var(--canvas-bg)}
.outpost-matrix-dot.is-active{z-index:2;color:var(--canvas-ink);font-weight:650}
.outpost-matrix-dot.is-active i{transform:scale(1.25)}
.outpost-source{display:flex;flex-wrap:wrap;gap:6px;color:var(--canvas-muted);font-size:11px;line-height:14px}
.outpost-source>span{color:var(--canvas-faint);font-weight:650;letter-spacing:.04em;text-transform:uppercase}
.outpost-source button,.outpost-sources button{padding:0;border:0;background:transparent;color:var(--canvas-link);font:inherit;text-align:left;text-decoration:underline;text-underline-offset:2px;text-decoration-color:color-mix(in srgb,var(--canvas-link) 45%,transparent);cursor:pointer}
.outpost-cite{display:inline-grid;min-width:15px;height:15px;margin:0 1px;padding:0 3px;place-items:center;border:0;border-radius:4px;background:var(--canvas-fill);color:var(--canvas-soft);font:inherit;font-size:11px;line-height:1;font-weight:650;vertical-align:2px;cursor:pointer}
.outpost-cite:hover:not(:disabled){background:var(--canvas-ink);color:var(--canvas-bg)}
.outpost-sources{display:grid;gap:6px;margin:0;padding:12px 0 0;border-top:1px solid var(--canvas-line);list-style:none;font-size:11px;line-height:15px}
.outpost-sources li{display:grid;grid-template-columns:18px 1fr;column-gap:6px}
.outpost-sources li>span{color:var(--canvas-faint);font-variant-numeric:tabular-nums}
.outpost-sources li>strong{color:var(--canvas-soft);font-weight:500}
.outpost-sources li>small{grid-column:2;color:var(--canvas-muted)}
.outpost-tabs{display:flex;flex-direction:column;gap:14px;width:100%;min-width:0}
.outpost-tablist{display:flex;gap:18px;border-bottom:1px solid var(--canvas-line);overflow-x:auto}
.outpost-tablist button{position:relative;display:inline-flex;align-items:center;gap:6px;padding:0 0 9px;border:0;background:transparent;color:var(--canvas-muted);font:inherit;font-weight:650;white-space:nowrap;cursor:pointer}
.outpost-tablist button:hover{color:var(--canvas-soft)}
.outpost-tablist button.is-active{color:var(--canvas-ink)}
.outpost-tablist button.is-active::after{content:"";position:absolute;right:0;bottom:-1px;left:0;height:2px;border-radius:2px;background:var(--canvas-ink)}
.outpost-tablist button span{padding:0 5px;border-radius:99px;background:var(--canvas-fill);color:var(--canvas-muted);font-size:11px;line-height:16px;font-variant-numeric:tabular-nums}
.outpost-tabpanel{min-width:0;animation:outpost-rise 200ms ease both}
.outpost-slider{display:grid;gap:8px;width:100%}
.outpost-slider-head{display:flex;justify-content:space-between;gap:12px;color:var(--canvas-soft)}
.outpost-slider-head strong{color:var(--canvas-ink);font-weight:650;font-variant-numeric:tabular-nums}
.outpost-slider input{width:100%;height:18px;margin:0;background:transparent;appearance:none;-webkit-appearance:none;cursor:pointer}
.outpost-slider input::-webkit-slider-runnable-track{height:4px;border-radius:99px;background:linear-gradient(to right,var(--canvas-ink) var(--fill),var(--canvas-fill) var(--fill))}
.outpost-slider input::-webkit-slider-thumb{width:16px;height:16px;margin-top:-6px;border:0;border-radius:50%;background:var(--canvas-ink);-webkit-appearance:none;transition:transform 120ms ease}
.outpost-slider input:active::-webkit-slider-thumb{transform:scale(1.15)}
.outpost-slider-marks{display:flex;justify-content:space-between;color:var(--canvas-faint);font-size:11px;font-variant-numeric:tabular-nums}
.outpost-ask,.outpost-copy{gap:6px}
.outpost-copy.is-copied{color:var(--canvas-success)}
.outpost-button.is-sent{gap:6px;opacity:1 !important;cursor:default}
.outpost-button.is-secondary.is-sent,.outpost-button.is-ghost.is-sent{color:var(--canvas-success)}
.outpost-copyblock{display:grid;border:1px solid var(--canvas-line);border-radius:var(--canvas-radius-surface);overflow:hidden}
.outpost-copyblock header{display:flex;justify-content:space-between;align-items:center;gap:8px;height:34px;padding:0 4px 0 12px;border-bottom:1px solid var(--canvas-line);color:var(--canvas-soft);font-weight:650}
.outpost-copyblock pre{margin:0;padding:12px;overflow:auto;color:var(--canvas-ink);font:inherit;line-height:20px;white-space:pre-wrap}
.outpost-copyblock pre.is-mono{font-family:var(--canvas-mono);font-size:13px}
.outpost-approval{display:grid;border:1px solid var(--canvas-line);border-radius:var(--canvas-radius-surface);overflow:hidden}
.outpost-approval header{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 8px 8px 12px;border-bottom:1px solid var(--canvas-line)}
.outpost-approval header .outpost-check span{color:var(--canvas-soft);font-weight:650;font-variant-numeric:tabular-nums}
.outpost-approval ul{margin:0;padding:0;list-style:none}
.outpost-approval li{border-bottom:1px solid var(--canvas-line);transition:background 120ms ease}
.outpost-approval li:last-child{border-bottom:0}
.outpost-approval li:hover{background:var(--canvas-fill-faint)}
.outpost-approval label{display:grid;grid-template-columns:16px 1fr auto;align-items:start;gap:10px;padding:9px 12px;cursor:pointer}
.outpost-approval input{margin:2px 0 0;accent-color:var(--canvas-ink)}
.outpost-approval-text{display:grid;gap:2px;min-width:0}
.outpost-approval-text strong{color:var(--canvas-ink);font-weight:500}
.outpost-approval li:not(.is-on) .outpost-approval-text strong{color:var(--canvas-muted);text-decoration:line-through;text-decoration-color:var(--canvas-faint)}
.outpost-approval-text small{color:var(--canvas-muted);font-size:11px;line-height:14px}
.outpost-approval-meta{color:var(--tone,var(--canvas-muted));font-size:11px;line-height:18px;font-variant-numeric:tabular-nums;white-space:nowrap}
.outpost-flow-scroll{width:100%;overflow-x:auto;padding-bottom:2px}
.outpost-flow{position:relative}
.outpost-flow svg{position:absolute;inset:0;overflow:visible}
.outpost-flow-edge path{fill:none;stroke:var(--canvas-line-strong);stroke-width:1.5;transition:stroke 120ms ease,opacity 120ms ease}
.outpost-flow-edge.is-active path{stroke:var(--canvas-ink)}
.outpost-flow-edge.is-dimmed{opacity:.35}
.outpost-flow-edge text{fill:var(--canvas-muted);font-size:11px}
.outpost-flow-node{position:absolute;display:grid;align-content:center;gap:1px;padding:0 10px 0 12px;border:1px solid var(--canvas-line-strong);border-radius:9px;background:var(--canvas-bg);transition:opacity 120ms ease,border-color 120ms ease}
.outpost-flow-node:hover{border-color:var(--canvas-ink)}
.outpost-flow-node.is-dimmed{opacity:.4}
.outpost-flow-node>i{position:absolute;top:9px;bottom:9px;left:-1px;width:2px;border-radius:2px;background:var(--tone)}
.outpost-flow-node strong{overflow:hidden;color:var(--canvas-ink);font-size:13px;font-weight:650;text-overflow:ellipsis;white-space:nowrap}
.outpost-flow-node small{overflow:hidden;color:var(--canvas-muted);font-size:11px;text-overflow:ellipsis;white-space:nowrap}
.outpost-slides{display:grid;gap:0;border:1px solid var(--canvas-line);border-radius:var(--canvas-radius-surface);overflow:hidden;outline:none}
.outpost-slides:focus-visible{border-color:var(--canvas-muted)}
.outpost-slides header{display:flex;align-items:center;gap:12px;height:36px;padding:0 12px;border-bottom:1px solid var(--canvas-line);color:var(--canvas-muted);font-size:11px;font-weight:650}
.outpost-slides header>span:first-child{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--canvas-soft)}
.outpost-slides-dots{display:flex;gap:4px}
.outpost-slides-dots button{width:6px;height:6px;padding:0;border:0;border-radius:99px;background:var(--canvas-line-strong);cursor:pointer;transition:width 180ms ease,background 180ms ease}
.outpost-slides-dots button.is-active{width:16px;background:var(--canvas-ink)}
.outpost-slides-count{font-variant-numeric:tabular-nums}
.outpost-slide{min-height:220px;padding:22px 20px;animation:outpost-rise 240ms ease both}
.outpost-slides footer{display:flex;justify-content:space-between;padding:8px;border-top:1px solid var(--canvas-line)}
@media(prefers-reduced-motion:reduce){
  .outpost-funnel-track b,.outpost-target-track>b,.outpost-tabpanel,.outpost-slide{animation:none}
}
@media(max-width:420px){
  .outpost-grid{grid-template-columns:1fr}
  .outpost-pie-layout{grid-template-columns:1fr}
  .outpost-pie-layout svg{max-width:200px;margin:auto}
  .outpost-stat>strong{font-size:18px}
  .outpost-keyvalue{grid-template-columns:1fr 1fr !important}
  .outpost-quadrant-label{display:none}
}
/* A canvas written inline in a chat reply sits between paragraphs, often in a narrow chat column. It reads as part of the answer: quiet headers, hairline rows, no box, no wrapping inside a cell. */
[data-canvas-inline] .outpost-table-wrap{overscroll-behavior-x:contain;scrollbar-width:thin}
[data-canvas-inline] .outpost-table-wrap table{width:100%;min-width:0;font-size:13px;line-height:18px}
[data-canvas-inline] .outpost-table-wrap th,[data-canvas-inline] .outpost-table-wrap td{padding:9px 14px 9px 0;vertical-align:middle;white-space:nowrap}
[data-canvas-inline] .outpost-table-wrap :is(th,td):last-child{padding-right:0}
[data-canvas-inline] .outpost-table-wrap td[data-type="text"]:not(:first-child){min-width:64px;white-space:normal;text-wrap:pretty}
[data-canvas-inline] .outpost-table-wrap th{padding-top:0;padding-bottom:8px;border-bottom:1px solid var(--canvas-line);color:var(--canvas-muted);font-size:11px;line-height:16px;font-weight:500}
[data-canvas-inline] .outpost-table-wrap.is-sticky th{position:static;background:transparent}
[data-canvas-inline] .outpost-table-wrap td{border-bottom:1px solid color-mix(in srgb,var(--canvas-line) 55%,transparent);color:var(--canvas-soft)}
[data-canvas-inline] .outpost-table-wrap tbody tr:last-child td{border-bottom:0}
[data-canvas-inline] .outpost-table-wrap td:first-child{color:var(--canvas-ink);font-weight:500}
[data-canvas-inline] .outpost-table-wrap tfoot td{padding:9px 14px 0 0;border-top:1px solid var(--canvas-line);font-weight:600}
[data-canvas-inline] .outpost-table-wrap tfoot td:last-child{padding-right:0}
[data-canvas-inline] .outpost-table-wrap .outpost-link{color:var(--canvas-ink);font-weight:500;text-decoration-color:color-mix(in srgb,var(--canvas-ink) 28%,transparent);text-underline-offset:3px;transition:text-decoration-color 150ms ease-out}
[data-canvas-inline] .outpost-table-wrap .outpost-link:hover{text-decoration-color:var(--canvas-ink)}
[data-canvas-inline] .outpost-table-wrap .outpost-pill{min-height:0;padding:2px 7px}
[data-canvas-inline] .outpost-pill:is(.outpost-tone-success,.outpost-tone-warning,.outpost-tone-danger,.outpost-tone-info){color:var(--tone);background:color-mix(in srgb,var(--tone) 14%,transparent)}
[data-canvas-inline] .outpost-verdict{gap:5px;padding:0}
[data-canvas-inline] .outpost-verdict-title{font-size:16px;line-height:1.45;font-weight:600;letter-spacing:-.01em}
[data-canvas-inline] .outpost-sources{gap:5px;padding-top:10px}
[data-canvas-inline] .outpost-sources button{color:var(--canvas-soft);text-decoration-color:color-mix(in srgb,var(--canvas-soft) 35%,transparent)}
[data-canvas-inline] .outpost-sources button:hover{color:var(--canvas-ink);text-decoration-color:var(--canvas-ink)}
[data-canvas-inline] .outpost-keyvalue dd{font-weight:600}
${BOARD_CSS}
`;
