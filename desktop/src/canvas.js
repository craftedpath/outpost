export const CANVAS_KINDS = ["canvas", "markdown", "stats", "table", "chart", "findings"];
export const CANVAS_LAYOUT_TYPES = ["tabs", "group", "grid"];
export const CANVAS_SECTION_TYPES = [...CANVAS_KINDS, ...CANVAS_LAYOUT_TYPES];
export const CANVAS_KIND_LABELS = {
  canvas: "Canvas",
  markdown: "Notes",
  stats: "Stats",
  table: "Table",
  chart: "Chart",
  findings: "Findings",
};
export const CANVAS_TONES = ["info", "success", "warning", "danger", "neutral"];
export const CANVAS_CHART_TYPES = ["bar", "line", "pie"];
export const CANVAS_COLUMN_ALIGNS = ["left", "center", "right"];
export const CANVAS_COLUMN_TYPES = ["text", "number", "bar"];

export function canvasPublicationIsLive(publication) {
  return Boolean(publication?.live);
}

const LIMITS = {
  title: 80,
  summary: 400,
  source: 160,
  timeRange: 80,
  label: 80,
  value: 80,
  detail: 240,
  findingTitle: 120,
  findingDetail: 400,
  stats: 8,
  columns: 12,
  rows: 80,
  series: 6,
  points: 80,
  slices: 10,
  findings: 12,
  referenceLines: 4,
  sections: 16,
  tabs: 6,
  gridItems: 4,
  id: 80,
  markdown: 16000,
};

function clipped(value, max) {
  return String(value ?? "").trim().slice(0, max);
}

function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

export function finiteNumber(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const text = String(value ?? "").trim();
  if (!text) return null;
  const parsed = Number(text.replace(/[$,%\s]/g, "").replace(/k$/i, "e3"));
  return Number.isFinite(parsed) ? parsed : null;
}

export function parseNumericCell(value) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const percent = text.endsWith("%");
  const parsed = finiteNumber(percent ? text.slice(0, -1) : text);
  if (parsed === null) return null;
  return { value: parsed, percent };
}

function oneOf(value, allowed, fallback = "") {
  const next = String(value || "").trim().toLowerCase();
  return allowed.includes(next) ? next : fallback;
}

function truthy(value, fallback = false) {
  if (value === undefined || value === null || value === "") return fallback;
  return value === true || value === "true" || value === 1 || value === "1";
}

function normalizeStats(items = []) {
  return asArray(items)
    .map((item) => ({
      label: clipped(item?.label, LIMITS.label),
      value: clipped(item?.value, LIMITS.value),
      detail: clipped(item?.detail, LIMITS.detail),
    }))
    .filter((item) => item.label && item.value)
    .slice(0, LIMITS.stats);
}

function normalizeColumn(item, index, rows = []) {
  const source = isObject(item) ? item : { label: item };
  const label = clipped(source.label ?? source.name ?? source.key, LIMITS.label);
  if (!label) return null;
  const type = oneOf(source.type, CANVAS_COLUMN_TYPES);
  const inferredNumber = !type && rows.length && rows.filter((row) => parseNumericCell(row[index])).length >= Math.ceil(rows.length / 2);
  const resolvedType = type || (inferredNumber ? "number" : "text");
  return {
    label,
    align: oneOf(source.align, CANVAS_COLUMN_ALIGNS, resolvedType === "number" || resolvedType === "bar" ? "right" : "left"),
    type: resolvedType,
  };
}

function normalizeTableRows(items = [], columnCount) {
  if (!columnCount) return [];
  return asArray(items)
    .map((item) => {
      const source = isObject(item) && (item.cells || item.values) ? item : { cells: item, tone: item?.tone };
      const cells = asArray(source.cells ?? source.values ?? item).map((cell) => clipped(cell, LIMITS.value)).slice(0, columnCount);
      while (cells.length < columnCount) cells.push("");
      return {
        cells,
        tone: oneOf(source.tone, CANVAS_TONES),
      };
    })
    .filter((row) => row.cells.some(Boolean))
    .slice(0, LIMITS.rows);
}

export function normalizeTable(args = {}) {
  const table = isObject(args.table) ? args.table : {};
  const rawRows = asArray(args.rows ?? table.rows);
  const previewRows = rawRows.map((item) => asArray(isObject(item) ? item.cells ?? item.values : item).map((cell) => String(cell ?? "")));
  const rawColumns = asArray(args.columns ?? table.columns);
  const aligns = asArray(args.column_align ?? args.columnAlign ?? table.column_align ?? table.columnAlign);
  const types = asArray(args.column_types ?? args.columnTypes ?? table.column_types ?? table.columnTypes);
  const columns = rawColumns
    .map((item, index) => normalizeColumn({
      ...(isObject(item) ? item : { label: item }),
      align: aligns[index] ?? (isObject(item) ? item.align : undefined),
      type: types[index] ?? (isObject(item) ? item.type : undefined),
    }, index, previewRows))
    .filter(Boolean)
    .slice(0, LIMITS.columns);
  const rows = normalizeTableRows(rawRows, columns.length);
  const tones = asArray(args.row_tones ?? args.rowTones ?? table.row_tones ?? table.rowTones);
  return {
    columns,
    rows: rows.map((row, index) => ({
      ...row,
      tone: row.tone || oneOf(tones[index], CANVAS_TONES),
    })),
    striped: truthy(args.striped ?? table.striped),
  };
}

function seriesFromPoints(item, categories) {
  const points = asArray(item?.points)
    .map((point) => {
      const y = finiteNumber(point?.y ?? point?.value);
      const x = clipped(point?.x ?? point?.label, LIMITS.label);
      return x && y !== null ? { x, y } : null;
    })
    .filter(Boolean)
    .slice(0, LIMITS.points);
  const byLabel = new Map(points.map((point) => [point.x, point.y]));
  const labels = categories.length ? categories : points.map((point) => point.x);
  return {
    name: clipped(item?.name, LIMITS.label),
    data: labels.map((label, index) => {
      if (byLabel.has(label)) return byLabel.get(label);
      return finiteNumber(asArray(item?.data)[index]);
    }),
    tone: oneOf(item?.tone, CANVAS_TONES),
  };
}

function normalizeSeriesList(items = [], categories = []) {
  return asArray(items)
    .map((item) => seriesFromPoints(item, categories))
    .filter((item) => item.name && item.data.some((value) => value !== null && Number.isFinite(value)))
    .map((item) => ({ ...item, data: item.data.map((value) => (value === null ? 0 : value)) }))
    .slice(0, LIMITS.series);
}

function normalizeSlices(items = []) {
  return asArray(items)
    .map((item) => ({
      label: clipped(item?.label ?? item?.name ?? item?.x, LIMITS.label),
      value: finiteNumber(item?.value ?? item?.y),
      tone: oneOf(item?.tone, CANVAS_TONES),
    }))
    .filter((item) => item.label && item.value !== null && item.value >= 0)
    .slice(0, LIMITS.slices);
}

function normalizeReferenceLines(items = []) {
  return asArray(items)
    .map((item) => ({
      value: finiteNumber(item?.value),
      label: clipped(item?.label, LIMITS.label),
      tone: oneOf(item?.tone, CANVAS_TONES, "neutral"),
    }))
    .filter((item) => item.value !== null)
    .slice(0, LIMITS.referenceLines);
}

function categoriesFrom(args, chart, seriesItems) {
  const listed = asArray(args.categories ?? chart.categories).map((item) => clipped(item, LIMITS.label)).filter(Boolean);
  if (listed.length) return listed.slice(0, LIMITS.points);
  const first = asArray(seriesItems)[0];
  const fromPoints = asArray(first?.points)
    .filter((point) => finiteNumber(point?.y ?? point?.value) !== null)
    .map((point) => clipped(point?.x ?? point?.label, LIMITS.label))
    .filter(Boolean);
  if (fromPoints.length) return fromPoints.slice(0, LIMITS.points);
  return asArray(first?.data).map((_, index) => String(index + 1)).slice(0, LIMITS.points);
}

export function chartHasData(chart) {
  if (!chart) return false;
  if (chart.type === "pie") return Boolean(chart.slices?.length);
  return Boolean(chart.categories?.length && chart.series?.length);
}

export function normalizeChart(args = {}) {
  const chart = isObject(args.chart) ? args.chart : {};
  const seriesItems = args.series ?? chart.series;
  const slices = normalizeSlices(args.slices ?? chart.slices ?? (String(args.chart_type ?? chart.type) === "pie" ? seriesItems : []));
  const categories = categoriesFrom(args, chart, seriesItems);
  const series = normalizeSeriesList(seriesItems, categories);
  let type = oneOf(args.chart_type ?? args.chartType ?? chart.type, CANVAS_CHART_TYPES);
  if (!type) type = slices.length && !series.length ? "pie" : series.length === 1 && categories.length <= 12 ? "bar" : "line";
  if (type === "pie" && !slices.length && series[0]) {
    slices.push(...series[0].data.map((value, index) => ({
      label: categories[index] || series[0].name,
      value: value < 0 ? 0 : value,
      tone: "",
    })).filter((item) => item.value > 0).slice(0, LIMITS.slices));
  }
  const stacked = truthy(args.stacked ?? chart.stacked);
  const normalized = truthy(args.normalized ?? chart.normalized);
  return {
    type,
    categories,
    series,
    slices: type === "pie" ? slices : [],
    stacked: stacked || normalized,
    horizontal: truthy(args.horizontal ?? chart.horizontal),
    normalized,
    fill: truthy(args.fill ?? chart.fill),
    donut: truthy(args.donut ?? chart.donut),
    xLabel: clipped(args.x_label ?? args.xLabel ?? chart.x_label ?? chart.xLabel, LIMITS.label),
    yLabel: clipped(args.y_label ?? args.yLabel ?? chart.y_label ?? chart.yLabel, LIMITS.label),
    valuePrefix: String(args.value_prefix ?? args.valuePrefix ?? chart.value_prefix ?? chart.valuePrefix ?? "").slice(0, 8),
    valueSuffix: String(args.value_suffix ?? args.valueSuffix ?? chart.value_suffix ?? chart.valueSuffix ?? "").slice(0, 12),
    beginAtZero: (args.begin_at_zero ?? args.beginAtZero ?? chart.begin_at_zero ?? chart.beginAtZero) !== false,
    yMin: finiteNumber(args.y_min ?? args.yMin ?? chart.y_min ?? chart.yMin),
    yMax: finiteNumber(args.y_max ?? args.yMax ?? chart.y_max ?? chart.yMax),
    showValues: args.show_values ?? args.showValues ?? chart.show_values ?? chart.showValues,
    referenceLines: normalizeReferenceLines(args.reference_lines ?? args.referenceLines ?? chart.reference_lines ?? chart.referenceLines),
  };
}

export function normalizeMarkdownBody(value) {
  return clipped(value, LIMITS.markdown);
}

function markdownFrom(source = {}) {
  return normalizeMarkdownBody(source.markdown ?? source.body);
}

function normalizeFindings(items = []) {
  return asArray(items)
    .map((item) => ({
      title: clipped(item?.title, LIMITS.findingTitle),
      detail: clipped(item?.detail, LIMITS.findingDetail),
      tone: oneOf(item?.tone, CANVAS_TONES, "info"),
    }))
    .filter((item) => item.title)
    .slice(0, LIMITS.findings);
}

export function formatChartValue(value, { prefix = "", suffix = "" } = {}) {
  if (!Number.isFinite(value)) return "";
  const abs = Math.abs(value);
  const text = abs >= 10000
    ? `${Number((value / 1000).toFixed(0))}k`
    : abs >= 1000
      ? `${Number((value / 1000).toFixed(1))}k`
      : Number.isInteger(value)
        ? String(value)
        : String(Number(value.toFixed(abs >= 10 ? 1 : 2)));
  return `${prefix}${text}${suffix}`;
}

export function chartDomain(chart) {
  const values = chart.type === "pie"
    ? (chart.slices || []).map((slice) => slice.value)
    : (chart.normalized
      ? [0, 100]
      : (chart.series || []).flatMap((item) => item.data));
  const marks = (chart.referenceLines || []).map((line) => line.value);
  const all = [...values, ...marks].filter((value) => Number.isFinite(value));
  let min = chart.yMin;
  let max = chart.yMax;
  if (min === null) min = chart.beginAtZero === false ? Math.min(...all) : Math.min(0, ...all);
  if (chart.stacked || chart.normalized) min = 0;
  if (max === null) {
    if (chart.normalized) max = 100;
    else if (chart.stacked) {
      max = Math.max(...(chart.categories || []).map((_, index) => (
        (chart.series || []).reduce((sum, item) => sum + (Number(item.data[index]) || 0), 0)
      )), 1);
    } else {
      max = Math.max(...all, 1);
    }
  }
  if (max === min) max = min + 1;
  return { min, max };
}

export function sortTableRows(rows = [], { index, direction, type } = {}) {
  if (!Number.isInteger(index) || (direction !== "asc" && direction !== "desc")) return rows;
  const factor = direction === "asc" ? 1 : -1;
  return [...rows].sort((left, right) => {
    const a = left.cells[index] || "";
    const b = right.cells[index] || "";
    if (type === "number" || type === "bar") {
      const aNum = parseNumericCell(a)?.value;
      const bNum = parseNumericCell(b)?.value;
      if (aNum !== undefined && bNum !== undefined && aNum !== null && bNum !== null) return (aNum - bNum) * factor;
    }
    return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }) * factor;
  });
}

export function canvasKindLabel(kind) {
  return CANVAS_KIND_LABELS[kind] || "Canvas";
}

function emptyChart() {
  return { type: "bar", categories: [], series: [], slices: [] };
}

function emptyTable() {
  return { columns: [], rows: [], striped: false };
}

function tableHasData(table) {
  return Boolean(table?.columns?.length && table?.rows?.length);
}

function sectionFromBags(type, bags, title = "") {
  if (type === "markdown" && bags.markdown) return { type, title, markdown: bags.markdown };
  if (type === "stats" && bags.stats?.length) return { type, title, items: bags.stats };
  if (type === "table" && tableHasData(bags.table)) return { type, title, table: bags.table };
  if (type === "chart" && chartHasData(bags.chart)) return { type, title, chart: bags.chart };
  if (type === "findings" && bags.findings?.length) return { type, title, items: bags.findings };
  return null;
}

export function defaultCanvasSections(bags = {}) {
  return CANVAS_KINDS.map((type) => sectionFromBags(type, bags)).filter(Boolean);
}

function flattenSections(sections = []) {
  return asArray(sections).flatMap((section) => {
    if (section?.type === "tabs") return flattenSections((section.tabs || []).flatMap((tab) => tab.sections || []));
    if (section?.type === "group" || section?.type === "grid") return flattenSections(section.sections || []);
    return section ? [section] : [];
  });
}

function bagsFromBlock(source = {}) {
  return {
    markdown: markdownFrom(source),
    stats: asArray(source.stats).length || asArray(source.items).length ? normalizeStats(source.items ?? source.stats) : [],
    table: asArray(source.columns).length || asArray(source.rows).length || isObject(source.table) ? normalizeTable(source) : emptyTable(),
    chart: source.chart_type || source.chartType || asArray(source.categories).length || asArray(source.series).length || asArray(source.slices).length || isObject(source.chart) ? normalizeChart(source) : emptyChart(),
    findings: asArray(source.findings).length ? normalizeFindings(source.findings) : [],
  };
}

function bagsHaveData(bags = {}) {
  return Boolean(bags.markdown || bags.stats?.length || tableHasData(bags.table) || chartHasData(bags.chart) || bags.findings?.length);
}

function normalizeChildSections(source = {}, parentBags = {}, deny = []) {
  const own = bagsFromBlock(source);
  const bags = bagsHaveData(own) ? own : parentBags;
  const listed = asArray(source.sections)
    .map((item) => normalizeSection(item, bags))
    .filter((section) => section && !deny.includes(section.type));
  return (listed.length ? listed : defaultCanvasSections(bags)).slice(0, LIMITS.sections);
}

function normalizeTabPane(pane = {}) {
  if (!isObject(pane) && typeof pane !== "string") return null;
  const source = typeof pane === "string" ? { label: pane } : pane;
  const label = clipped(source.label ?? source.title, LIMITS.label);
  if (!label) return null;
  const sections = normalizeChildSections(source, bagsFromBlock(source), ["tabs"]);
  return sections.length ? { label, sections } : null;
}

function normalizeTabsSection(source = {}, title = "") {
  const panes = asArray(source.tabs ?? source.items ?? source.panes)
    .map((pane) => normalizeTabPane(pane))
    .filter(Boolean)
    .slice(0, LIMITS.tabs);
  return panes.length >= 2 ? { type: "tabs", title, tabs: panes } : null;
}

function normalizeGroupSection(source = {}, title = "") {
  if (!title) return null;
  const sections = normalizeChildSections(source, bagsFromBlock(source), ["tabs", "group"]);
  return sections.length ? {
    type: "group",
    title,
    collapsed: truthy(source.collapsed),
    sections,
  } : null;
}

function normalizeGridSection(source = {}, title = "") {
  const sections = normalizeChildSections(source, bagsFromBlock(source), ["tabs", "grid"]);
  if (sections.length < 2) return sections[0] || null;
  return {
    type: "grid",
    title,
    columns: finiteNumber(source.columns) === 3 ? 3 : 2,
    sections: sections.slice(0, LIMITS.gridItems),
  };
}

function normalizeSection(item, bags = {}) {
  const source = typeof item === "string" ? { type: item } : isObject(item) ? item : null;
  if (!source) return null;
  const type = oneOf(source.type ?? source.kind, CANVAS_SECTION_TYPES);
  if (!type) return null;
  const title = clipped(source.title, LIMITS.title);
  if (type === "tabs") return normalizeTabsSection(source, title);
  if (type === "group") return normalizeGroupSection(source, title);
  if (type === "grid") return normalizeGridSection(source, title);
  if (type === "markdown") {
    const markdown = markdownFrom(source) || bags.markdown;
    return sectionFromBags(type, { markdown }, title);
  }
  if (type === "stats") {
    const hasOwn = asArray(source.items).length || asArray(source.stats).length || source.label;
    return sectionFromBags(type, { stats: hasOwn ? normalizeStats(source.items ?? source.stats ?? [source]) : bags.stats }, title);
  }
  if (type === "table") {
    const hasOwn = asArray(source.columns).length || asArray(source.rows).length || isObject(source.table);
    return sectionFromBags(type, { table: hasOwn ? normalizeTable(source) : bags.table }, title);
  }
  if (type === "chart") {
    const ownsChart = asArray(source.categories).length || asArray(source.series).length || asArray(source.slices).length || isObject(source.chart) || source.chart_type || source.chartType;
    return sectionFromBags(type, { chart: ownsChart ? normalizeChart(source) : bags.chart }, title);
  }
  const hasOwn = asArray(source.items).length || asArray(source.findings).length || source.detail;
  return sectionFromBags(type, { findings: hasOwn ? normalizeFindings(source.items ?? source.findings ?? [source]) : bags.findings }, title);
}

export function normalizeCanvasSections(args = {}, bags = {}) {
  const listed = asArray(args.sections).map((item) => normalizeSection(item, bags)).filter(Boolean);
  if (listed.length) return listed.slice(0, LIMITS.sections);
  const fromTabs = normalizeTabsSection({ tabs: args.tabs });
  if (fromTabs) return [fromTabs];
  return defaultCanvasSections(bags).slice(0, LIMITS.sections);
}

export function resolveCanvasSections(canvas = {}) {
  if (Array.isArray(canvas.sections) && canvas.sections.length) return canvas.sections;
  return defaultCanvasSections({
    markdown: canvas.markdown,
    stats: canvas.stats,
    table: canvas.table?.columns ? canvas.table : normalizeTable(canvas),
    chart: canvas.chart?.type || canvas.chart?.categories ? canvas.chart : normalizeChart(canvas),
    findings: canvas.findings,
  });
}

function firstSection(sections, type) {
  return sections.find((section) => section.type === type) || null;
}

export function normalizePresentCanvas(args = {}) {
  const title = clipped(args.title, LIMITS.title);
  if (!title) throw new Error("Enter a canvas title.");
  const requestedKind = String(args.kind || "").trim().toLowerCase();
  if (requestedKind && !CANVAS_KINDS.includes(requestedKind)) throw new Error(`Choose a kind: ${CANVAS_KINDS.join(", ")}.`);

  const canvasSource = String(args.canvas_source ?? args.canvasSource ?? "").trim();
  if (canvasSource) {
    if (requestedKind && requestedKind !== "canvas") throw new Error("Use kind canvas when canvas_source is present.");
    return {
      id: clipped(args.id ?? args.canvas_id ?? args.canvasId, LIMITS.id),
      title,
      kind: "canvas",
      summary: clipped(args.summary ?? args.summaryText, LIMITS.summary),
      source: clipped(args.source, LIMITS.source),
      timeRange: clipped(args.time_range ?? args.timeRange, LIMITS.timeRange),
      question: clipped(args.question, 300),
      shape: clipped(args.shape, 20),
      canvasSource,
      file: args.file && typeof args.file === "object" ? args.file : null,
      markdown: "",
      stats: [],
      table: emptyTable(),
      chart: emptyChart(),
      columns: [],
      rows: [],
      series: [],
      findings: [],
      sections: [],
    };
  }
  if (requestedKind === "canvas") throw new Error("Include canvas_source with the complete TSX canvas.");

  const bags = {
    markdown: markdownFrom(args),
    stats: normalizeStats(args.stats),
    table: normalizeTable(args),
    chart: normalizeChart(args),
    findings: normalizeFindings(args.findings),
  };
  const sections = normalizeCanvasSections(args, bags);
  const flat = flattenSections(sections);
  const table = firstSection(flat, "table")?.table || bags.table || emptyTable();
  const chart = firstSection(flat, "chart")?.chart || bags.chart || emptyChart();
  const markdown = firstSection(flat, "markdown")?.markdown || bags.markdown || "";
  const stats = firstSection(flat, "stats")?.items || bags.stats;
  const findings = firstSection(flat, "findings")?.items || bags.findings;
  const kind = requestedKind || flat[0]?.type || "";
  if (!CANVAS_KINDS.includes(kind)) throw new Error(`Choose a kind: ${CANVAS_KINDS.join(", ")}.`);

  const canvas = {
    id: clipped(args.id ?? args.canvas_id ?? args.canvasId, LIMITS.id),
    title,
    kind,
    summary: clipped(args.summary ?? args.summaryText, LIMITS.summary),
    source: clipped(args.source, LIMITS.source),
    timeRange: clipped(args.time_range ?? args.timeRange, LIMITS.timeRange),
    markdown,
    stats,
    table,
    chart,
    columns: table.columns.map((column) => column.label),
    rows: table.rows.map((row) => row.cells),
    series: chart.series.map((item) => ({
      name: item.name,
      points: chart.categories.map((label, index) => ({ x: label, y: item.data[index] })),
      tone: item.tone,
    })),
    findings,
    sections,
  };

  if (!sections.length) {
    throw new Error("Include markdown, stats, a table, a chart series, or findings.");
  }
  return canvas;
}

export function createCanvasMessage({
  id,
  canvas,
  runId,
  botId,
  groupChatId,
} = {}) {
  const next = canvas?.title ? canvas : normalizePresentCanvas(canvas);
  return {
    id,
    author: "canvas",
    text: next.title,
    time: "Now",
    canvas: next,
    runId: runId || null,
    botId: botId || null,
    groupChatId: groupChatId || null,
  };
}

export function findCanvasByStableId(messages = [], canvasId) {
  const id = String(canvasId || "").trim();
  if (!id) return null;
  return (messages || []).find((message) => message?.author === "canvas" && message.canvas?.id === id) || null;
}

export function appendCanvasMessage(conversation, request, { id } = {}) {
  const canvas = request?.canvas?.title ? request.canvas : normalizePresentCanvas(request);
  const messages = conversation.messages || [];
  const replace = request.replace !== false;
  const existing = replace ? findCanvasByStableId(messages, canvas.id) : null;
  if (existing) {
    return {
      ...conversation,
      messages: [...messages.filter((message) => message.id !== existing.id), {
        ...existing,
        text: canvas.title,
        time: "Now",
        canvas,
        runId: request.runId || existing.runId,
        botId: request.botId || existing.botId,
      }],
    };
  }
  if (!id) return conversation;
  if (messages.some((message) => message.id === id || (message.author === "canvas" && message.runId && message.runId === request.runId && message.canvas?.title === canvas.title && !canvas.id))) {
    return conversation;
  }
  return {
    ...conversation,
    messages: [...messages, createCanvasMessage({
      id,
      canvas,
      runId: request.runId,
      botId: request.botId,
      groupChatId: request.groupChatId,
    })],
  };
}

export function findCanvasMessage(messages = [], canvasId) {
  return (messages || []).find((message) => message?.author === "canvas" && message.id === canvasId) || null;
}

export function listCanvasMessages(messages = []) {
  return (messages || []).filter((message) => message?.author === "canvas" && message.canvas?.title);
}

function canvasChatName(chat, fallback) {
  return String(chat?.chatTitle || chat?.preview || fallback || "Chat").trim();
}

export function listWorkspaceCanvases(conversations = []) {
  return (conversations || []).flatMap((conversation) => {
    const previousChats = Array.isArray(conversation.previousChats) ? [...conversation.previousChats].reverse() : [];
    const chats = [
      ...previousChats.map((chat) => ({
        chat,
        chatId: chat.id,
        chatName: canvasChatName(chat, "Previous chat"),
        current: false,
      })),
      {
        chat: conversation,
        chatId: conversation.id,
        chatName: canvasChatName(conversation, "Current chat"),
        current: true,
      },
    ];
    return chats.flatMap(({ chat, chatId, chatName, current }) => (
      listCanvasMessages(chat.messages).map((message) => ({
        conversationId: conversation.id,
        conversationName: conversation.name || "Chat",
        chatId,
        chatName,
        current,
        message,
        canvas: message.canvas,
      }))
    ));
  });
}

export function findCanvasRecord(conversations = [], canvasId) {
  const id = String(canvasId || "").trim();
  if (!id) return null;
  return listWorkspaceCanvases(conversations).find((record) => record.message.id === id) || null;
}

/**
 * Finds the card a `delete_canvas` run removed. A card presented earlier in
 * the same run is known to main only by its stable or canvas id, so match on
 * those as well as the message id, inside the run's conversation.
 */
export function findDeletedCanvasRecord(conversations = [], { conversationId, messageId, canvasId, fileId } = {}) {
  const owner = conversations.filter((conversation) => conversation?.id === conversationId);
  const records = listWorkspaceCanvases(owner);
  const id = String(messageId || "").trim();
  const stableId = String(canvasId || "").trim();
  const storageId = String(fileId || "").trim();
  return (id && records.find((record) => record.message.id === id))
    || (stableId && records.find((record) => record.canvas?.id === stableId))
    || (storageId && records.find((record) => record.canvas?.file?.id === storageId))
    || null;
}

/**
 * Finds the local canvas behind a published Project canvas record, matched
 * by the canvas id stored in `data.source_canvas_id`.
 */
export function findPublishedCanvasRecord(conversations = [], projectRecord = {}) {
  const fileId = String(projectRecord?.data?.source_canvas_id || "").trim();
  if (!fileId) return null;
  return listWorkspaceCanvases(conversations).find(({ canvas }) => (
    canvas?.kind === "canvas" && String(canvas.file?.id || canvas.id || "").trim() === fileId
  )) || null;
}

export function publicWorkspaceCanvas(record = {}) {
  const canvas = record.canvas;
  if (!canvas?.title) return null;
  return {
    id: String(record.id || record.message?.id || "").trim(),
    canvas_id: String(record.canvas_id || record.canvasId || canvas.id || "").trim(),
    conversation_id: String(record.conversation_id || record.conversationId || "").trim(),
    conversation_name: String(record.conversation_name || record.conversationName || "").trim() || "Chat",
    chat_id: String(record.chat_id || record.chatId || "").trim(),
    chat_name: String(record.chat_name || record.chatName || "").trim(),
    title: canvas.title,
    kind: canvas.kind || "",
    summary: canvas.summary || "",
    source: canvas.source || "",
    time_range: canvas.timeRange || "",
    created_at: String(record.created_at || record.createdAt || record.message?.createdAt || "").trim(),
    canvas,
  };
}

export function workspaceCanvasCatalog(conversations = []) {
  return listWorkspaceCanvases(conversations).map(publicWorkspaceCanvas).filter(Boolean);
}

export function normalizeWorkspaceCanvasRecord(record = {}) {
  if (record.canvas?.title) return publicWorkspaceCanvas(record);
  return null;
}

export function findWorkspaceCanvas(records = [], ref) {
  const id = String(ref || "").trim();
  if (!id) return null;
  return records.find((record) => (
    record.id === id
    || record.canvas_id === id
    || record.message?.id === id
    || record.canvas?.id === id
  )) || null;
}

export function summarizeWorkspaceCanvas(record = {}) {
  return {
    id: record.id || "",
    canvas_id: record.canvas_id || "",
    conversation_id: record.conversation_id || record.conversationId || "",
    conversation_name: record.conversation_name || record.conversationName || "",
    title: record.title || record.canvas?.title || "",
    kind: record.kind || record.canvas?.kind || "",
    summary: record.summary || record.canvas?.summary || "",
    source: record.source || record.canvas?.source || "",
    time_range: record.time_range || record.canvas?.timeRange || "",
    created_at: record.created_at || record.createdAt || record.message?.createdAt || "",
  };
}

export function upsertWorkspaceCanvas(records = [], next) {
  const record = normalizeWorkspaceCanvasRecord(next);
  if (!record) return records;
  const index = records.findIndex((item) => (
    (record.canvas_id && item.canvas_id === record.canvas_id && item.conversation_id === record.conversation_id)
    || (record.id && item.id === record.id && item.conversation_id === record.conversation_id)
  ));
  if (index < 0) return [...records, record];
  const copy = [...records];
  copy[index] = { ...copy[index], ...record };
  return copy;
}

export function filterCanvasRecords(records = [], { query = "", kind = "", conversationId = "", chatId = "" } = {}) {
  const needle = String(query || "").trim().toLowerCase();
  return records.filter((record) => {
    const canvas = record.canvas || record;
    const recordKind = canvas.kind || record.kind || "";
    const recordConversationId = record.conversationId || record.conversation_id || "";
    const recordChatId = record.chatId || record.chat_id || recordConversationId;
    if (kind && recordKind !== kind) return false;
    if (conversationId && recordConversationId !== conversationId) return false;
    if (chatId && recordChatId !== chatId) return false;
    if (!needle) return true;
    const haystack = [
      canvas.title || record.title,
      canvas.summary || record.summary,
      canvas.source || record.source,
      canvas.markdown,
      record.conversationName || record.conversation_name,
      record.chatName || record.chat_name,
      canvasKindLabel(recordKind),
    ].join(" ").toLowerCase();
    return haystack.includes(needle);
  });
}

export function removeCanvasMessage(conversation, canvasId) {
  const id = String(canvasId || "").trim();
  if (!id || !conversation) return conversation;
  const messages = (conversation.messages || []).filter((message) => message.id !== id);
  let changed = messages.length !== (conversation.messages || []).length;
  const previousChats = (conversation.previousChats || []).map((chat) => {
    const chatMessages = (chat.messages || []).filter((message) => message.id !== id);
    if (chatMessages.length === (chat.messages || []).length) return chat;
    changed = true;
    return { ...chat, messages: chatMessages };
  });
  if (!changed) return conversation;
  return { ...conversation, messages, previousChats };
}
