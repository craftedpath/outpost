import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  appendCanvasMessage,
  canvasPublicationIsLive,
  chartDomain,
  createCanvasMessage,
  filterCanvasRecords,
  findCanvasMessage,
  findCanvasRecord,
  findDeletedCanvasRecord,
  findPublishedCanvasRecord,
  findWorkspaceCanvas,
  formatChartValue,
  listCanvasMessages,
  listWorkspaceCanvases,
  normalizePresentCanvas,
  publicWorkspaceCanvas,
  removeCanvasMessage,
  sortTableRows,
  summarizeWorkspaceCanvas,
  upsertWorkspaceCanvas,
  workspaceCanvasCatalog,
} from "../src/canvas.js";
import { removeCanvasEverywhere } from "../electron/canvases/canvas-removal.mjs";

const maven = { id: "maven", name: "Maven", messages: [] };

test("a live publication remains visible without implying that edits were republished", () => {
  const previous = { canvasId: "report", live: true, revision: 1 };
  assert.equal(canvasPublicationIsLive(previous), true);
  assert.equal(canvasPublicationIsLive({ ...previous, revision: 2 }), true);
  assert.equal(canvasPublicationIsLive({ ...previous, live: false, revision: 2 }), false);
});

test("normalizePresentCanvas keeps populated sections and drops empty ones", () => {
  const canvas = normalizePresentCanvas({
    title: "API error rate by service",
    kind: "table",
    summary: "Search is the outlier.",
    source: "Datadog",
    time_range: "last 7 days",
    stats: [{ label: "Error rate", value: "2.4%", detail: "p95" }, { label: "", value: "skip" }],
    columns: ["Service", "Errors"],
    rows: [["search", "41"], ["", ""], ["billing", "3"]],
    series: [{ name: "Errors", points: [{ x: "Mon", y: "12" }, { x: "Tue", y: "bad" }] }],
    findings: [{ title: "Search retries", detail: "Timeouts on /query", tone: "warning" }],
  });
  assert.equal(canvas.title, "API error rate by service");
  assert.equal(canvas.timeRange, "last 7 days");
  assert.deepEqual(canvas.stats, [{ label: "Error rate", value: "2.4%", detail: "p95" }]);
  assert.deepEqual(canvas.rows, [["search", "41"], ["billing", "3"]]);
  assert.equal(canvas.table.columns[1].type, "number");
  assert.equal(canvas.table.columns[1].align, "right");
  assert.deepEqual(canvas.chart.categories, ["Mon"]);
  assert.deepEqual(canvas.chart.series[0].data, [12]);
  assert.equal(canvas.findings[0].tone, "warning");
  assert.deepEqual(canvas.sections.map((section) => section.type), ["stats", "table", "chart", "findings"]);
});

test("normalizePresentCanvas requires a title and data", () => {
  assert.throws(() => normalizePresentCanvas({ kind: "stats", stats: [{ label: "A", value: "1" }] }), /title/);
  assert.throws(() => normalizePresentCanvas({ title: "Usage", kind: "dashboard" }), /kind/);
  assert.throws(() => normalizePresentCanvas({ title: "Usage", kind: "stats" }), /markdown, stats, a table/);
});

test("markdown-only canvases default to notes and stay first in the default stack", () => {
  const canvas = normalizePresentCanvas({
    title: "Invoice aging",
    id: "invoice-aging",
    markdown: "## Past due\n\nAcme is the outlier.\n\n> Watch the $12k row.",
    stats: [{ label: "Past due", value: "$12,400" }],
  });
  assert.equal(canvas.kind, "markdown");
  assert.match(canvas.markdown, /Acme is the outlier/);
  assert.deepEqual(canvas.sections.map((section) => section.type), ["markdown", "stats"]);
  assert.equal(canvas.sections[0].markdown.includes("Past due"), true);
});

test("sections set render order and allow more than one chart", () => {
  const canvas = normalizePresentCanvas({
    title: "Latency review",
    sections: [
      { type: "stats", items: [{ label: "p95", value: "180 ms" }] },
      {
        type: "chart",
        title: "p95 by day",
        chart_type: "line",
        categories: ["Mon", "Tue"],
        series: [{ name: "p95", data: [180, 210] }],
        y_label: "Latency (ms)",
      },
      {
        type: "table",
        title: "Slow routes",
        columns: ["Route", "p95"],
        rows: [["/search", "240"]],
      },
      {
        type: "chart",
        title: "Share",
        slices: [{ label: "OK", value: 90 }, { label: "Error", value: 10 }],
      },
    ],
  });
  assert.equal(canvas.kind, "stats");
  assert.deepEqual(canvas.sections.map((section) => section.type), ["stats", "chart", "table", "chart"]);
  assert.equal(canvas.sections[1].title, "p95 by day");
  assert.equal(canvas.sections[1].chart.type, "line");
  assert.equal(canvas.sections[3].chart.type, "pie");
});

test("sections can reorder top-level bags", () => {
  const canvas = normalizePresentCanvas({
    title: "Usage",
    kind: "table",
    columns: ["Day", "Calls"],
    rows: [["Mon", "12"]],
    series: [{ name: "Calls", points: [{ x: "Mon", y: 12 }] }],
    sections: ["chart", "table"],
  });
  assert.deepEqual(canvas.sections.map((section) => section.type), ["chart", "table"]);
});

test("tabs become named panes and keep the first pane's data", () => {
  const canvas = normalizePresentCanvas({
    title: "Latency review",
    tabs: [
      {
        label: "Overview",
        stats: [{ label: "p95", value: "180 ms" }],
        chart_type: "line",
        categories: ["Mon", "Tue"],
        series: [{ name: "p95", data: [180, 210] }],
      },
      {
        label: "Slow routes",
        columns: ["Route", "p95"],
        rows: [["/search", "240"], ["/billing", "90"]],
      },
    ],
  });
  assert.equal(canvas.kind, "stats");
  assert.equal(canvas.sections[0].type, "tabs");
  assert.deepEqual(canvas.sections[0].tabs.map((tab) => tab.label), ["Overview", "Slow routes"]);
  assert.equal(canvas.sections[0].tabs[0].sections[1].chart.type, "line");
  assert.equal(canvas.table.rows[0].cells[0], "/search");
});

test("group and grid compose nested host layout", () => {
  const canvas = normalizePresentCanvas({
    title: "Latency review",
    sections: [
      {
        type: "grid",
        sections: [
          { type: "stats", items: [{ label: "p95", value: "180 ms" }] },
          { type: "chart", chart_type: "line", categories: ["Mon"], series: [{ name: "p95", data: [180] }] },
        ],
      },
      {
        type: "group",
        title: "Slow routes",
        collapsed: true,
        columns: ["Route", "p95"],
        rows: [["/search", "240"]],
      },
    ],
  });
  assert.equal(canvas.sections[0].type, "grid");
  assert.equal(canvas.sections[0].columns, 2);
  assert.deepEqual(canvas.sections[0].sections.map((section) => section.type), ["stats", "chart"]);
  assert.equal(canvas.sections[1].type, "group");
  assert.equal(canvas.sections[1].collapsed, true);
  assert.equal(canvas.sections[1].sections[0].table.rows[0].cells[0], "/search");
  assert.equal(canvas.kind, "stats");
});

test("listCanvasMessages returns reopenable cards in thread order", () => {
  const first = appendCanvasMessage(maven, {
    canvas: normalizePresentCanvas({ title: "Usage", kind: "stats", stats: [{ label: "Calls", value: "12" }] }),
  }, { id: "canvas-1" });
  const next = appendCanvasMessage(first, {
    canvas: normalizePresentCanvas({ title: "Errors", kind: "table", columns: ["Service"], rows: [["search"]] }),
  }, { id: "canvas-2" });
  assert.deepEqual(listCanvasMessages(next.messages).map((message) => message.canvas.title), ["Usage", "Errors"]);
});

test("workspace canvas catalog can be listed and reread by id", () => {
  const usage = appendCanvasMessage(maven, {
    canvas: normalizePresentCanvas({
      id: "usage",
      title: "Usage",
      kind: "stats",
      markdown: "Calls held flat.",
      stats: [{ label: "Calls", value: "12" }],
    }),
  }, { id: "canvas-1" });
  const catalog = workspaceCanvasCatalog([usage]);
  assert.equal(catalog[0].canvas_id, "usage");
  assert.equal(findWorkspaceCanvas(catalog, "usage").title, "Usage");
  assert.equal(findWorkspaceCanvas(catalog, "canvas-1").canvas.stats[0].value, "12");
  assert.equal(summarizeWorkspaceCanvas(catalog[0]).kind, "stats");
  const next = upsertWorkspaceCanvas(catalog, publicWorkspaceCanvas({
    conversationId: "maven",
    conversationName: "Maven",
    message: usage.messages[0],
    canvas: normalizePresentCanvas({
      id: "usage",
      title: "Usage",
      kind: "stats",
      stats: [{ label: "Calls", value: "18" }],
    }),
  }));
  assert.equal(next.length, 1);
  assert.equal(next[0].canvas.stats[0].value, "18");
  assert.deepEqual(filterCanvasRecords(catalog, { query: "held flat" }).map((record) => record.title), ["Usage"]);
});

test("workspace canvases can be filtered and removed", () => {
  const usage = appendCanvasMessage(maven, {
    canvas: normalizePresentCanvas({ title: "Usage", kind: "stats", source: "Datadog", stats: [{ label: "Calls", value: "12" }] }),
  }, { id: "canvas-1" });
  const errors = appendCanvasMessage(usage, {
    canvas: normalizePresentCanvas({ title: "Errors", kind: "table", columns: ["Service"], rows: [["search"]] }),
  }, { id: "canvas-2" });
  const billing = {
    id: "billing",
    name: "Billing",
    messages: appendCanvasMessage({ id: "billing", name: "Billing", messages: [] }, {
      canvas: normalizePresentCanvas({ title: "Past due", kind: "stats", stats: [{ label: "Due", value: "$80" }] }),
    }, { id: "canvas-3" }).messages,
  };
  const records = listWorkspaceCanvases([errors, billing]);
  assert.equal(records.length, 3);
  assert.equal(findCanvasRecord([errors, billing], "canvas-3").conversationName, "Billing");
  assert.deepEqual(filterCanvasRecords(records, { kind: "table" }).map((record) => record.canvas.title), ["Errors"]);
  assert.deepEqual(filterCanvasRecords(records, { query: "datadog" }).map((record) => record.canvas.title), ["Usage"]);
  assert.deepEqual(filterCanvasRecords(records, { conversationId: "billing" }).map((record) => record.canvas.title), ["Past due"]);
  assert.equal(removeCanvasMessage(errors, "canvas-1").messages.length, 1);
  assert.equal(removeCanvasMessage(errors, "canvas-1").messages[0].id, "canvas-2");
});

test("workspace canvases include every parked chat for each teammate", () => {
  const current = appendCanvasMessage(maven, {
    canvas: normalizePresentCanvas({ title: "Current report", kind: "stats", stats: [{ label: "Calls", value: "12" }] }),
  }, { id: "canvas-current" });
  const bot = {
    ...current,
    chatTitle: "Current analysis",
    previousChats: [
      {
        id: "chat-recent",
        chatTitle: "Recent analysis",
        messages: [createCanvasMessage({
          id: "canvas-recent",
          canvas: normalizePresentCanvas({ title: "Recent report", kind: "stats", stats: [{ label: "Calls", value: "10" }] }),
        })],
      },
      {
        id: "chat-old",
        chatTitle: "Older analysis",
        messages: [createCanvasMessage({
          id: "canvas-old",
          canvas: normalizePresentCanvas({ title: "Older report", kind: "stats", stats: [{ label: "Calls", value: "8" }] }),
        })],
      },
    ],
  };

  const records = listWorkspaceCanvases([bot]);
  assert.deepEqual(records.map((record) => record.message.id), ["canvas-old", "canvas-recent", "canvas-current"]);
  assert.deepEqual(filterCanvasRecords(records, { conversationId: "maven" }).map((record) => record.canvas.title), ["Older report", "Recent report", "Current report"]);
  assert.deepEqual(filterCanvasRecords(records, { chatId: "chat-recent" }).map((record) => record.canvas.title), ["Recent report"]);
  assert.equal(findCanvasRecord([bot], "canvas-old").chatName, "Older analysis");

  const removed = removeCanvasMessage(bot, "canvas-recent");
  assert.deepEqual(removed.previousChats[0].messages, []);
  assert.equal(removed.messages.length, 1);
});

test("the same canvas id replaces the existing chat card", () => {
  const first = appendCanvasMessage(maven, {
    canvas: normalizePresentCanvas({
      id: "latency",
      title: "p95 latency",
      kind: "stats",
      stats: [{ label: "p95", value: "210 ms" }],
    }),
  }, { id: "canvas-1" });
  const next = appendCanvasMessage(first, {
    canvas: normalizePresentCanvas({
      id: "latency",
      title: "p95 latency",
      kind: "stats",
      stats: [{ label: "p95", value: "180 ms" }],
    }),
  }, { id: "canvas-2" });
  assert.equal(next.messages.length, 1);
  assert.equal(next.messages[0].id, "canvas-1");
  assert.equal(next.messages[0].canvas.stats[0].value, "180 ms");
});

test("a refreshed canvas card moves to the bottom of the chat", () => {
  const presented = appendCanvasMessage(maven, {
    canvas: normalizePresentCanvas({ id: "latency", title: "p95 latency", kind: "stats", stats: [{ label: "p95", value: "210 ms" }] }),
    runId: "run-1",
  }, { id: "canvas-1" });
  const discussed = {
    ...presented,
    messages: [
      ...presented.messages,
      { id: "user-2", author: "user", text: "Drop the staging rows" },
      { id: "reply-2", author: "bot", text: "Updating the card.", runId: "run-2" },
    ],
  };
  const refreshed = appendCanvasMessage(discussed, {
    canvas: normalizePresentCanvas({ id: "latency", title: "p95 latency", kind: "stats", stats: [{ label: "p95", value: "180 ms" }] }),
    runId: "run-2",
  }, { id: "canvas-2" });
  assert.deepEqual(refreshed.messages.map((message) => message.id), ["user-2", "reply-2", "canvas-1"]);
  assert.equal(refreshed.messages.at(-1).canvas.stats[0].value, "180 ms");
  assert.equal(refreshed.messages.at(-1).runId, "run-2");
  assert.equal(listCanvasMessages(refreshed.messages).length, 1);
});

test("the same stable canvas id remains isolated between chats", () => {
  const canvas = normalizePresentCanvas({ title: "Weekly usage", kind: "stats", stats: [{ label: "Calls", value: "12" }] });
  canvas.id = "weekly-usage";
  const first = upsertWorkspaceCanvas([], { id: "message-1", conversation_id: "maven", canvas });
  const second = upsertWorkspaceCanvas(first, { id: "message-1", conversation_id: "researcher", canvas: { ...canvas, title: "Research usage" } });
  assert.equal(second.length, 2);
  assert.deepEqual(second.map((record) => record.conversation_id), ["maven", "researcher"]);
});

test("charts accept bar, line, and pie options with units and reference lines", () => {
  const latency = normalizePresentCanvas({
    title: "p95 latency",
    kind: "chart",
    chart_type: "line",
    categories: ["Mon", "Tue", "Wed"],
    series: [{ name: "p95", data: [180, 210, 190], tone: "info" }],
    y_label: "Latency (ms)",
    x_label: "Day",
    value_suffix: " ms",
    begin_at_zero: false,
    reference_lines: [{ value: 200, label: "Budget", tone: "warning" }],
    fill: true,
  });
  assert.equal(latency.chart.type, "line");
  assert.equal(latency.chart.yLabel, "Latency (ms)");
  assert.equal(latency.chart.valueSuffix, " ms");
  assert.equal(latency.chart.beginAtZero, false);
  assert.equal(latency.chart.referenceLines[0].label, "Budget");
  assert.deepEqual(chartDomain(latency.chart), { min: 180, max: 210 });

  const share = normalizePresentCanvas({
    title: "Traffic share",
    kind: "chart",
    slices: [{ label: "IDE", value: 70 }, { label: "CLI", value: 30 }],
    donut: true,
  });
  assert.equal(share.chart.type, "pie");
  assert.equal(share.chart.donut, true);
  assert.equal(share.chart.slices[0].label, "IDE");

  const stacked = normalizePresentCanvas({
    title: "Accepted vs rejected",
    kind: "chart",
    chart_type: "bar",
    categories: ["Mon", "Tue"],
    series: [
      { name: "Accepted", data: [70, 80], tone: "success" },
      { name: "Rejected", data: [30, 20], tone: "danger" },
    ],
    stacked: true,
  });
  assert.equal(stacked.chart.stacked, true);
  assert.deepEqual(chartDomain(stacked.chart), { min: 0, max: 100 });
});

test("tables infer number columns, keep tones, and sort numerically", () => {
  const canvas = normalizePresentCanvas({
    title: "Invoice aging",
    kind: "table",
    columns: ["Customer", "Past due"],
    rows: [["Acme", "$400"], ["Beta", "$1,200"], ["North", "$80"]],
    row_tones: ["warning", "danger", ""],
    striped: true,
  });
  assert.equal(canvas.table.columns[1].type, "number");
  assert.equal(canvas.table.rows[1].tone, "danger");
  assert.equal(canvas.table.striped, true);
  assert.deepEqual(sortTableRows(canvas.table.rows, { index: 1, direction: "desc", type: "number" }).map((row) => row.cells[0]), [
    "Beta",
    "Acme",
    "North",
  ]);
});

test("formatChartValue keeps units compact", () => {
  assert.equal(formatChartValue(180, { suffix: " ms" }), "180 ms");
  assert.equal(formatChartValue(1200, { prefix: "$" }), "$1.2k");
});

test("appendCanvasMessage stores a clickable chat card", () => {
  const next = appendCanvasMessage(maven, {
    canvas: normalizePresentCanvas({
      title: "Invoice aging",
      kind: "stats",
      stats: [{ label: "Past due", value: "$12,400" }],
    }),
    runId: "run-1",
    botId: "maven",
  }, { id: "canvas-1" });
  assert.equal(next.messages[0].author, "canvas");
  assert.equal(next.messages[0].text, "Invoice aging");
  assert.equal(findCanvasMessage(next.messages, "canvas-1").canvas.kind, "stats");
  assert.equal(appendCanvasMessage(next, {
    canvas: next.messages[0].canvas,
    runId: "run-1",
  }, { id: "canvas-2" }), next);
});

test("createCanvasMessage keeps the title as preview text", () => {
  const message = createCanvasMessage({
    id: "canvas-1",
    canvas: { title: "Weekly usage", kind: "chart", stats: [], columns: [], rows: [], series: [{ name: "Calls", points: [{ x: "W1", y: 4 }] }], findings: [] },
  });
  assert.equal(message.author, "canvas");
  assert.equal(message.text, "Weekly usage");
});

test("the open canvas topbar ellipsizes the title so action buttons stay fully visible", async () => {
  const [app, styles] = await Promise.all([
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
  ]);
  const topbarRule = styles.match(/\n\.inspector__topbar\s*\{([^}]*)\}/)?.[1] || "";
  const titleRule = styles.match(/\.inspector__topbar > strong\s*\{([^}]*)\}/)?.[1] || "";
  const actionsRule = styles.match(/\.inspector__topbar > div\s*\{([^}]*)\}/)?.[1] || "";
  const projectButtonRule = styles.match(/\.ow-button\.canvas-project__button\s*\{([^}]*)\}/)?.[1] || "";

  assert.match(app, /<strong title=\{openCanvas\?\.title \|\| "Canvas"\}>/);
  assert.match(await readFile(new URL("../src/CanvasProjectControl.jsx", import.meta.url), "utf8"), /<span>\{label\}<\/span>/);
  assert.match(topbarRule, /min-width:\s*0/);
  assert.match(topbarRule, /overflow:\s*hidden/);
  assert.match(titleRule, /flex:\s*1 1 0/);
  assert.match(titleRule, /min-width:\s*0/);
  assert.match(titleRule, /text-overflow:\s*ellipsis/);
  assert.match(styles, /\.canvas-pane__toolbar > strong \{[^}]*text-overflow: ellipsis/, "Code Canvases tab titles ellipsize the same way");
  assert.match(actionsRule, /flex:\s*none/);
  assert.doesNotMatch(projectButtonRule, /max-width:/);
  assert.match(styles, /\.ow-button\.canvas-project__button\.has-placement \{ max-width:\s*160px;/);
});

test("published Project canvases resolve to the local canvas that made them", () => {
  const canvasMessage = { id: "message-canvas", author: "canvas", canvas: { id: "canvas", title: "Launch plan", kind: "canvas", file: { id: "canvas-42" } } };
  const reportMessage = { id: "message-report", author: "canvas", canvas: { id: "canvas-42", title: "Usage", kind: "stats" } };
  const conversations = [
    { id: "maven", name: "Maven", messages: [reportMessage] },
    { id: "growth", name: "Growth", messages: [], previousChats: [{ id: "chat-1", messages: [canvasMessage] }] },
  ];
  const found = findPublishedCanvasRecord(conversations, { url: "https://example.test/a", data: { source_canvas_id: "canvas-42" } });
  assert.equal(found.conversationId, "growth");
  assert.equal(found.message.id, "message-canvas");
  assert.equal(findPublishedCanvasRecord(conversations, { url: "https://example.test/a", data: {} }), null);
  assert.equal(findPublishedCanvasRecord(conversations, { data: { source_canvas_id: "missing" } }), null);
});

test("findDeletedCanvasRecord matches by message, stable, or canvas id inside the run's conversation", () => {
  const card = { id: "message-1", author: "canvas", canvas: { id: "report", title: "Report", kind: "canvas", file: { id: "report-canvas" } } };
  const conversations = [
    { id: "agent", messages: [card] },
    { id: "other", messages: [{ id: "message-2", author: "canvas", canvas: { id: "report", title: "Same id elsewhere", kind: "canvas", file: { id: "report-2" } } }] },
  ];
  assert.equal(findDeletedCanvasRecord(conversations, { conversationId: "agent", messageId: "message-1" }).message.id, "message-1");
  assert.equal(findDeletedCanvasRecord(conversations, { conversationId: "agent", messageId: "agent:report", canvasId: "report" }).message.id, "message-1");
  assert.equal(findDeletedCanvasRecord(conversations, { conversationId: "agent", fileId: "report-canvas" }).message.id, "message-1");
  assert.equal(findDeletedCanvasRecord(conversations, { conversationId: "other", canvasId: "report" }).message.id, "message-2");
  assert.equal(findDeletedCanvasRecord(conversations, { conversationId: "missing", canvasId: "report" }), null);
});

test("removeCanvasEverywhere unpublishes, archives Documents by both ids, and deletes the canvas", async () => {
  const calls = [];
  const result = await removeCanvasEverywhere({ fileId: "report-canvas", canvasId: "report" }, {
    canvasManager: { async remove(id) { calls.push(["remove", id]); } },
    publications: {
      async list() { return { "report-canvas": { live: true } }; },
      async unpublish({ id }) { calls.push(["unpublish", id]); },
    },
    workspace: {
      async archiveCanvasDocuments(id) {
        calls.push(["archive", id]);
        return { archived: id === "report" ? [{ id: "doc-1", title: "Report" }] : [] };
      },
    },
  });
  assert.deepEqual(calls, [["unpublish", "report-canvas"], ["archive", "report-canvas"], ["archive", "report"], ["remove", "report-canvas"]]);
  assert.deepEqual(result, { removed: true, unpublished: true, archived: [{ id: "doc-1", title: "Report" }], warnings: [] });
});

test("removeCanvasEverywhere still deletes the canvas when the workspace or publisher fails", async () => {
  const removed = [];
  const result = await removeCanvasEverywhere({ fileId: "draft" }, {
    canvasManager: { async remove(id) { removed.push(id); } },
    publications: { async list() { throw new Error("offline"); } },
    workspace: { async archiveCanvasDocuments() { throw new Error("signed out"); } },
  });
  assert.deepEqual(removed, ["draft"]);
  assert.equal(result.unpublished, false);
  assert.equal(result.warnings.length, 2);
  assert.match(result.warnings[1], /signed out/);
  await assert.rejects(() => removeCanvasEverywhere({}, { canvasManager: { async remove() {} } }), /Only canvases/);
});
