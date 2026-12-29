import { useMemo, useState } from "react";
import { Browsers, CaretDown, CaretRight, CaretUp, ChartBar, SidebarSimple, Table, TextAlignLeft, TrendUp, Warning } from "@phosphor-icons/react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  canvasKindLabel,
  canvasPublicationIsLive,
  chartDomain,
  chartHasData,
  formatChartValue,
  parseNumericCell,
  resolveCanvasSections,
  sortTableRows,
} from "./canvas";
import { normalizeMarkdownTables } from "./markdownTables";
import { CanvasFrame } from "./CanvasFrame";

function KindIcon({ kind, size = 14 }) {
  if (kind === "canvas") return <Browsers size={size} weight="bold" />;
  if (kind === "markdown") return <TextAlignLeft size={size} weight="bold" />;
  if (kind === "table") return <Table size={size} weight="bold" />;
  if (kind === "findings") return <Warning size={size} weight="bold" />;
  if (kind === "chart") return <TrendUp size={size} weight="bold" />;
  return <ChartBar size={size} weight="bold" />;
}

const markdownComponents = {
  a({ href, children, node: _node, ...props }) {
    return <a href={href} target="_blank" rel="noreferrer" {...props}>{children}</a>;
  },
  table({ children, node: _node, ...props }) {
    return (
      <div className="message__table-wrap">
        <table {...props}>{children}</table>
      </div>
    );
  },
};

function CanvasMarkdown({ markdown }) {
  if (!markdown) return null;
  return (
    <section className="canvas-panel__markdown" aria-label="Notes">
      <div className="message__markdown">
        <Markdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
          {normalizeMarkdownTables(markdown)}
        </Markdown>
      </div>
    </section>
  );
}

export function CanvasChip({ message, active = false, onOpen, publication }) {
  const canvas = message?.canvas;
  if (!canvas?.title) return null;
  return (
    <article className={`canvas-chip${active ? " is-active" : ""}`}>
      <button
        type="button"
        className="canvas-chip__button"
        onClick={() => onOpen?.(message)}
        aria-pressed={active}
        title={active ? "Return to inline view" : undefined}
        aria-label={active ? `Close ${canvas.title}` : `Open ${canvas.title}`}
      >
        <span className="canvas-chip__icon" aria-hidden="true"><KindIcon kind={canvas.kind} /></span>
        <span className="canvas-chip__copy">
          <strong>{canvas.title}</strong>
          <span>{canvas.timeRange || canvasKindLabel(canvas.kind)}{canvasPublicationIsLive(publication) ? " · Live" : ""}</span>
        </span>
        {active && <SidebarSimple size={18} weight="fill" mirrored aria-hidden="true" />}
      </button>
    </article>
  );
}

function CanvasStats({ stats = [] }) {
  if (!stats.length) return null;
  return (
    <section className="canvas-panel__stats" aria-label="Stats">
      {stats.map((stat) => (
        <div className="canvas-stat" key={`${stat.label}-${stat.value}`}>
          <span className="canvas-stat__label">{stat.label}</span>
          <strong>{stat.value}</strong>
          {stat.detail ? <span className="canvas-stat__detail">{stat.detail}</span> : null}
        </div>
      ))}
    </section>
  );
}

function TableMeter({ cell, max = 0 }) {
  const parsed = parseNumericCell(cell);
  if (!parsed) return cell || "";
  const width = Math.max(0, Math.min(100, parsed.percent ? parsed.value : (max ? (parsed.value / max) * 100 : parsed.value)));
  return (
    <span className="canvas-meter">
      <span className="canvas-meter__track" aria-hidden="true"><span className="canvas-meter__fill" style={{ width: `${width}%` }} /></span>
      <span>{cell}</span>
    </span>
  );
}

function CanvasTable({ table }) {
  const columns = table?.columns || [];
  const [sort, setSort] = useState({ index: -1, direction: "" });
  const rows = useMemo(
    () => sortTableRows(table?.rows || [], { index: sort.index, direction: sort.direction, type: columns[sort.index]?.type }),
    [table?.rows, sort, columns],
  );
  if (!columns.length || !rows.length) return null;
  const barMax = columns.map((column, index) => (
    column.type === "bar"
      ? Math.max(0, ...rows.map((row) => parseNumericCell(row.cells[index])?.value || 0))
      : 0
  ));

  function toggleSort(index) {
    setSort((current) => {
      if (current.index !== index) return { index, direction: "asc" };
      if (current.direction === "asc") return { index, direction: "desc" };
      return { index: -1, direction: "" };
    });
  }

  return (
    <section className="canvas-panel__table" aria-label="Table">
      <div className={`canvas-table-wrap${table.striped ? " is-striped" : ""}`}>
        <table>
          <thead>
            <tr>
              {columns.map((column, index) => {
                const active = sort.index === index;
                return (
                  <th key={`${column.label}-${index}`} className={`is-${column.align}`}>
                    <button type="button" className="canvas-table__sort" onClick={() => toggleSort(index)}>
                      <span>{column.label}</span>
                      {active && sort.direction === "desc"
                        ? <CaretDown size={10} weight="bold" />
                        : <CaretUp size={10} weight="bold" className={active ? "" : "is-idle"} />}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rowIndex) => (
              <tr key={`${row.cells[0] || "row"}-${rowIndex}`}>
                {columns.map((column, cellIndex) => (
                  <td key={`${column.label}-${cellIndex}`} className={`is-${column.align}${row.tone && cellIndex === 0 ? ` has-tone is-${row.tone}` : ""}`}>
                    {column.type === "bar" ? <TableMeter cell={row.cells[cellIndex]} max={barMax[cellIndex]} /> : row.cells[cellIndex] || ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function toneClass(tone, index = 0) {
  return tone ? `is-${tone}` : `is-series-${index % 6}`;
}

function polar(cx, cy, radius, angle) {
  const rad = ((angle - 90) * Math.PI) / 180;
  return [cx + radius * Math.cos(rad), cy + radius * Math.sin(rad)];
}

function slicePath(cx, cy, radius, start, end, inner = 0) {
  const [x1, y1] = polar(cx, cy, radius, start);
  const [x2, y2] = polar(cx, cy, radius, end);
  const large = end - start > 180 ? 1 : 0;
  if (!inner) return `M ${cx} ${cy} L ${x1} ${y1} A ${radius} ${radius} 0 ${large} 1 ${x2} ${y2} Z`;
  const [ix1, iy1] = polar(cx, cy, inner, start);
  const [ix2, iy2] = polar(cx, cy, inner, end);
  return `M ${x1} ${y1} A ${radius} ${radius} 0 ${large} 1 ${x2} ${y2} L ${ix2} ${iy2} A ${inner} ${inner} 0 ${large} 0 ${ix1} ${iy1} Z`;
}

function ChartLegend({ items = [] }) {
  if (items.length < 2) return null;
  return (
    <ul className="canvas-chart__legend">
      {items.map((item, index) => (
        <li key={item.name} className={`canvas-chart__legend-item ${toneClass(item.tone, index)}`}>{item.name}</li>
      ))}
    </ul>
  );
}

function ChartTooltip({ text }) {
  if (!text) return null;
  return <p className="canvas-chart__tooltip">{text}</p>;
}

function CanvasCartesianChart({ chart }) {
  const [hover, setHover] = useState(-1);
  const width = 400;
  const height = chart.horizontal ? Math.max(180, 28 + chart.categories.length * 22) : 200;
  const pad = {
    top: 22,
    right: chart.referenceLines.some((line) => line.label) ? 56 : 16,
    bottom: chart.xLabel ? 42 : 32,
    left: chart.yLabel ? 52 : 42,
  };
  const innerWidth = width - pad.left - pad.right;
  const innerHeight = height - pad.top - pad.bottom;
  const { min, max } = chartDomain(chart);
  const range = max - min || 1;
  const format = (value) => formatChartValue(value, { prefix: chart.normalized ? "" : chart.valuePrefix, suffix: chart.normalized ? "%" : chart.valueSuffix });
  const along = (index, count) => {
    const span = chart.horizontal ? innerHeight : innerWidth;
    return (count <= 1 ? span / 2 : ((index + 0.5) / count) * span);
  };
  const valueTo = (value) => {
    const span = chart.horizontal ? innerWidth : innerHeight;
    return ((value - min) / range) * span;
  };
  const showValues = chart.showValues === true || (chart.showValues !== false && !chart.stacked && chart.series.length === 1 && chart.categories.length <= 8);
  const groupSize = chart.horizontal ? innerHeight / Math.max(chart.categories.length, 1) : innerWidth / Math.max(chart.categories.length, 1);
  const barThickness = chart.stacked || chart.series.length === 1
    ? Math.max(6, groupSize * 0.56)
    : Math.max(4, groupSize / (chart.series.length + 1.2));

  function stackedValue(categoryIndex, seriesIndex) {
    return chart.series.slice(0, seriesIndex).reduce((sum, item) => {
      const raw = Number(item.data[categoryIndex]) || 0;
      if (chart.normalized) {
        const total = chart.series.reduce((all, next) => all + (Number(next.data[categoryIndex]) || 0), 0) || 1;
        return sum + (raw / total) * 100;
      }
      return sum + raw;
    }, 0);
  }

  function seriesValue(item, categoryIndex) {
    const raw = Number(item.data[categoryIndex]) || 0;
    if (!chart.normalized) return raw;
    const total = chart.series.reduce((sum, next) => sum + (Number(next.data[categoryIndex]) || 0), 0) || 1;
    return (raw / total) * 100;
  }

  const hoverText = hover >= 0 && (chart.series.length > 1 || chart.stacked || !showValues)
    ? `${chart.categories[hover]} · ${chart.series.map((item) => `${item.name} ${format(seriesValue(item, hover))}`).join(" · ")}`
    : "";

  return (
    <>
      <svg className="canvas-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={[chart.yLabel, chart.xLabel].filter(Boolean).join(" by ") || "Chart"}>
        <line className="canvas-chart__axis" x1={pad.left} y1={pad.top} x2={pad.left} y2={height - pad.bottom} />
        <line className="canvas-chart__axis" x1={pad.left} y1={height - pad.bottom} x2={width - pad.right} y2={height - pad.bottom} />
        <text className="canvas-chart__tick" x={pad.left - 6} y={pad.top + 4} textAnchor="end">{format(max)}</text>
        <text className="canvas-chart__tick" x={pad.left - 6} y={height - pad.bottom} textAnchor="end">{format(min)}</text>
        {chart.yLabel ? <text className="canvas-chart__axis-label" x={12} y={pad.top + innerHeight / 2} transform={`rotate(-90 12 ${pad.top + innerHeight / 2})`} textAnchor="middle">{chart.yLabel}</text> : null}
        {chart.xLabel ? <text className="canvas-chart__axis-label" x={pad.left + innerWidth / 2} y={height - 6} textAnchor="middle">{chart.xLabel}</text> : null}
        {chart.referenceLines.map((line) => {
          const offset = valueTo(line.value);
          if (chart.horizontal) {
            const x = pad.left + offset;
            return (
              <g key={`${line.value}-${line.label}`}>
                <line className={`canvas-chart__ref ${toneClass(line.tone)}`} x1={x} y1={pad.top} x2={x} y2={height - pad.bottom} />
                {line.label ? <text className={`canvas-chart__ref-label ${toneClass(line.tone)}`} x={x + 4} y={pad.top + 10}>{line.label}</text> : null}
              </g>
            );
          }
          const y = height - pad.bottom - offset;
          return (
            <g key={`${line.value}-${line.label}`}>
              <line className={`canvas-chart__ref ${toneClass(line.tone)}`} x1={pad.left} y1={y} x2={width - pad.right} y2={y} />
              {line.label ? <text className={`canvas-chart__ref-label ${toneClass(line.tone)}`} x={width - pad.right + 4} y={y + 3}>{line.label}</text> : null}
            </g>
          );
        })}
        {chart.categories.map((label, index) => {
          const skip = chart.categories.length > 8 && index % Math.ceil(chart.categories.length / 8) !== 0;
          if (chart.horizontal) {
            const y = pad.top + along(index, chart.categories.length);
            return skip ? null : <text key={label} className="canvas-chart__tick" x={pad.left - 6} y={y + 3} textAnchor="end">{label}</text>;
          }
          const x = pad.left + along(index, chart.categories.length);
          return skip ? null : <text key={label} className="canvas-chart__tick" x={x} y={height - pad.bottom + 12} textAnchor="middle">{label}</text>;
        })}
        {chart.type === "line" ? chart.series.map((item, seriesIndex) => {
          const points = item.data.map((value, index) => {
            const x = pad.left + along(index, chart.categories.length);
            const y = height - pad.bottom - valueTo(value);
            return `${x},${y}`;
          }).join(" ");
          const area = chart.fill
            ? `${pad.left + along(0, chart.categories.length)},${height - pad.bottom} ${points} ${pad.left + along(item.data.length - 1, chart.categories.length)},${height - pad.bottom}`
            : "";
          return (
            <g key={item.name} className={toneClass(item.tone, seriesIndex)}>
              {area ? <polyline className="canvas-chart__fill" points={area} /> : null}
              <polyline className="canvas-chart__line" fill="none" points={points} />
              {item.data.map((value, index) => {
                const x = pad.left + along(index, chart.categories.length);
                const y = height - pad.bottom - valueTo(value);
                return (
                  <circle
                    key={`${item.name}-${index}`}
                    className="canvas-chart__dot"
                    cx={x}
                    cy={y}
                    r={hover === index ? 3.5 : 2.5}
                    onMouseEnter={() => setHover(index)}
                    onMouseLeave={() => setHover(-1)}
                  />
                );
              })}
            </g>
          );
        }) : chart.categories.map((label, categoryIndex) => (
          <g key={label} onMouseEnter={() => setHover(categoryIndex)} onMouseLeave={() => setHover(-1)}>
            {chart.series.map((item, seriesIndex) => {
              const value = seriesValue(item, categoryIndex);
              const start = chart.stacked ? stackedValue(categoryIndex, seriesIndex) : 0;
              const size = valueTo(value);
              const offset = valueTo(start);
              if (chart.horizontal) {
                const y = pad.top + along(categoryIndex, chart.categories.length) - (chart.stacked ? barThickness / 2 : (barThickness * chart.series.length) / 2) + (chart.stacked ? 0 : seriesIndex * barThickness);
                return (
                  <rect
                    key={`${item.name}-${label}`}
                    className={`canvas-chart__bar ${toneClass(item.tone, chart.series.length === 1 ? categoryIndex : seriesIndex)}`}
                    x={pad.left + offset}
                    y={y}
                    width={Math.max(1, size)}
                    height={barThickness}
                    rx="2"
                  />
                );
              }
              const x = pad.left + along(categoryIndex, chart.categories.length) - (chart.stacked ? barThickness / 2 : (barThickness * chart.series.length) / 2) + (chart.stacked ? 0 : seriesIndex * barThickness);
              const y = height - pad.bottom - offset - size;
              return (
                <g key={`${item.name}-${label}`}>
                  <rect
                    className={`canvas-chart__bar ${toneClass(item.tone, chart.series.length === 1 ? categoryIndex : seriesIndex)}`}
                    x={x}
                    y={y}
                    width={barThickness}
                    height={Math.max(1, size)}
                    rx="2"
                  />
                  {showValues && !chart.stacked ? <text className="canvas-chart__value" x={x + barThickness / 2} y={y - 4} textAnchor="middle">{format(value)}</text> : null}
                </g>
              );
            })}
          </g>
        ))}
      </svg>
      <ChartLegend items={chart.series} />
      <ChartTooltip text={hoverText} />
    </>
  );
}

function CanvasPieChart({ chart }) {
  const [hover, setHover] = useState(-1);
  const total = chart.slices.reduce((sum, slice) => sum + slice.value, 0) || 1;
  const size = 188;
  const cx = size / 2;
  const cy = size / 2;
  const radius = 74;
  let cursor = 0;
  return (
    <>
      <svg className="canvas-chart canvas-chart--pie" viewBox={`0 0 ${size} ${size}`} role="img" aria-label="Share">
        {chart.slices.map((slice, index) => {
          const sweep = (slice.value / total) * 360;
          const start = cursor;
          cursor += sweep;
          return (
            <path
              key={slice.label}
              className={`canvas-chart__slice ${toneClass(slice.tone, index)}${hover === index ? " is-hot" : ""}`}
              d={slicePath(cx, cy, hover === index ? radius + 3 : radius, start, start + Math.max(sweep, 0.01), chart.donut ? 42 : 0)}
              onMouseEnter={() => setHover(index)}
              onMouseLeave={() => setHover(-1)}
            />
          );
        })}
        {chart.donut ? <text className="canvas-chart__total" x={cx} y={cy + 4} textAnchor="middle">{formatChartValue(total, { prefix: chart.valuePrefix, suffix: chart.valueSuffix })}</text> : null}
      </svg>
      <ChartLegend items={chart.slices.map((slice) => ({ name: `${slice.label} ${Math.round((slice.value / total) * 100)}%`, tone: slice.tone }))} />
      <ChartTooltip text={hover >= 0 ? `${chart.slices[hover].label} · ${formatChartValue(chart.slices[hover].value, { prefix: chart.valuePrefix, suffix: chart.valueSuffix })}` : ""} />
    </>
  );
}

function CanvasChart({ chart }) {
  if (!chartHasData(chart)) return null;
  return (
    <section className="canvas-panel__chart" aria-label={chart.type === "pie" ? "Pie chart" : "Chart"}>
      {chart.type === "pie" ? <CanvasPieChart chart={chart} /> : <CanvasCartesianChart chart={chart} />}
    </section>
  );
}

function CanvasFindings({ findings = [] }) {
  if (!findings.length) return null;
  return (
    <section className="canvas-panel__findings" aria-label="Findings">
      {findings.map((finding) => (
        <div className={`canvas-finding canvas-finding--${finding.tone || "info"}`} key={finding.title}>
          <strong>{finding.title}</strong>
          {finding.detail ? <p>{finding.detail}</p> : null}
        </div>
      ))}
    </section>
  );
}

export function CanvasTabList({ items = [], activeId, onSelect, label = "Canvases" }) {
  if (items.length < 2) return null;
  return (
    <div className="canvas-tabs" role="tablist" aria-label={label}>
      {items.map((item) => {
        const selected = String(item.id) === String(activeId);
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={selected}
            className={selected ? "is-selected" : ""}
            onClick={() => onSelect?.(item)}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

function CanvasSections({ sections = [] }) {
  return sections.map((section, index) => (
    <CanvasSection section={section} key={`${section.type}-${section.title || index}-${section.collapsed ? "closed" : "open"}`} />
  ));
}

function CanvasTabs({ section }) {
  const tabs = section.tabs || [];
  const [active, setActive] = useState(0);
  const index = Math.min(Math.max(active, 0), Math.max(tabs.length - 1, 0));
  const pane = tabs[index];
  return (
    <div className="canvas-panel__tabs">
      {section.title ? <h3 className="canvas-panel__heading">{section.title}</h3> : null}
      <CanvasTabList
        items={tabs.map((tab, tabIndex) => ({ id: String(tabIndex), label: tab.label }))}
        activeId={String(index)}
        onSelect={(item) => setActive(Number(item.id))}
        label={section.title || "Views"}
      />
      <CanvasSections sections={pane?.sections} />
    </div>
  );
}

function CanvasGroup({ section }) {
  const [open, setOpen] = useState(!section.collapsed);
  return (
    <div className="canvas-panel__group">
      <button
        type="button"
        className="canvas-group__toggle"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <span>{section.title}</span>
        {open ? <CaretDown size={10} weight="bold" /> : <CaretRight size={10} weight="bold" />}
      </button>
      {open ? <CanvasSections sections={section.sections} /> : null}
    </div>
  );
}

function CanvasGrid({ section }) {
  return (
    <div className="canvas-panel__block">
      {section.title ? <h3 className="canvas-panel__heading">{section.title}</h3> : null}
      <div className={`canvas-panel__grid is-${section.columns || 2}`}>
        <CanvasSections sections={section.sections} />
      </div>
    </div>
  );
}

function CanvasSection({ section }) {
  if (section.type === "tabs") return <CanvasTabs section={section} />;
  if (section.type === "group") return <CanvasGroup section={section} />;
  if (section.type === "grid") return <CanvasGrid section={section} />;
  const heading = section.title ? <h3 className="canvas-panel__heading">{section.title}</h3> : null;
  if (section.type === "markdown") {
    return (
      <div className="canvas-panel__block">
        {heading}
        <CanvasMarkdown markdown={section.markdown} />
      </div>
    );
  }
  if (section.type === "stats") {
    return (
      <div className="canvas-panel__block">
        {heading}
        <CanvasStats stats={section.items} />
      </div>
    );
  }
  if (section.type === "table") {
    return (
      <div className="canvas-panel__block">
        {heading}
        <CanvasTable table={section.table} />
      </div>
    );
  }
  if (section.type === "chart") {
    return (
      <div className="canvas-panel__block">
        {heading}
        <CanvasChart chart={section.chart} />
      </div>
    );
  }
  return (
    <div className="canvas-panel__block">
      {heading}
      <CanvasFindings findings={section.items} />
    </div>
  );
}

/** `markupTools` shows the canvas markup rail; the app turns it on only in full-screen views. */
export function CanvasInspector({ canvas, onCanvasAction, markupTools = true }) {
  if (!canvas) return null;
  if (canvas.kind === "canvas" && canvas.file?.id) return <CanvasFrame canvas={canvas} onAction={onCanvasAction} markupTools={markupTools} />;
  const sections = resolveCanvasSections(canvas);
  const caption = [canvas.source, canvas.timeRange].filter(Boolean).join(" · ");
  return (
    <div className="canvas-panel">
      {canvas.summary ? <p className="canvas-panel__summary">{canvas.summary}</p> : null}
      <CanvasSections sections={sections} />
      {caption ? <p className="canvas-panel__caption">{caption}</p> : null}
    </div>
  );
}
