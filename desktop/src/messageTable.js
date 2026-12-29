import { MESSAGE_TOKEN_RE } from "./messageTextTokens.js";

/** A reply table is big, and gets Show all and Full screen, past 8 rows or 5 columns. */
export const BIG_TABLE_ROWS = 8;
export const BIG_TABLE_COLUMNS = 5;
/** Rows a big table shows in the reply until Show all. */
export const INLINE_TABLE_ROWS = 10;

export function isBigTable({ rows, columns }) {
  return rows > BIG_TABLE_ROWS || columns > BIG_TABLE_COLUMNS;
}

function hastText(node) {
  if (!node) return "";
  if (node.type === "text") return node.value || "";
  if (node.type === "element" && node.tagName === "br") return " ";
  return (node.children || []).map(hastText).join("");
}

function cellText(node) {
  return hastText(node).replace(MESSAGE_TOKEN_RE, "").replace(/\s+/g, " ").trim();
}

function elements(node, tagName) {
  return (node?.children || []).filter((child) => child.type === "element" && (!tagName || child.tagName === tagName));
}

/** Column labels and plain-text rows from a markdown table's hast node, for the full-screen view and CSV. */
export function tableData(node) {
  const sections = elements(node);
  const rowsOf = (section) => elements(section, "tr");
  const head = sections.find((section) => section.tagName === "thead");
  const bodies = sections.filter((section) => section.tagName === "tbody");
  const headRow = head ? rowsOf(head)[0] : null;
  const columns = headRow ? elements(headRow).map(cellText) : [];
  const rows = bodies.flatMap(rowsOf).map((row) => {
    const cells = elements(row).map(cellText);
    return columns.length ? columns.map((_, index) => cells[index] ?? "") : cells;
  });
  return { columns, rows };
}

const NUMERIC_CELL = /^[-+]?[$€£¥]?\s?[-+]?[\d.,]+\s?(%|[kKmMbB]|x)?$/;

/** A column sorts as numbers when every filled cell reads as one; dashes and blanks count as empty. */
export function isNumericColumn(rows, index) {
  let seen = 0;
  for (const row of rows) {
    const value = String(row[index] ?? "").trim();
    if (!value || /^[-—–]$/.test(value)) continue;
    if (!NUMERIC_CELL.test(value)) return false;
    seen += 1;
  }
  return seen > 0;
}

function numberValue(value) {
  const cleaned = String(value ?? "").replace(/[^\d.-]/g, "");
  if (!cleaned || cleaned === "-" || cleaned === ".") return null;
  const number = Number(cleaned);
  return Number.isFinite(number) ? number : null;
}

/** Sorts rows by one column. Numbers compare as numbers; empty cells go last either way. */
export function sortRows(rows, { index, direction }, numeric = false) {
  if (index < 0 || !direction) return rows;
  const sign = direction === "asc" ? 1 : -1;
  return [...rows].sort((left, right) => {
    if (numeric) {
      const a = numberValue(left[index]);
      const b = numberValue(right[index]);
      if (a === null && b === null) return 0;
      if (a === null) return 1;
      if (b === null) return -1;
      return (a - b) * sign;
    }
    return String(left[index] ?? "").localeCompare(String(right[index] ?? ""), undefined, { numeric: true, sensitivity: "base" }) * sign;
  });
}

/** Header clicks: numbers start high to low, text A to Z, the opposite next, then back to the reply's order. */
export function nextSort(current, index, numeric) {
  const first = numeric ? "desc" : "asc";
  const second = numeric ? "asc" : "desc";
  if (current.index !== index) return { index, direction: first };
  if (current.direction === first) return { index, direction: second };
  return { index: -1, direction: "" };
}

/** Rows with any cell containing every word of the query, case-insensitive. */
export function filterRows(rows, query) {
  const words = String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return rows;
  return rows.filter((row) => {
    const text = row.join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

function csvCell(value) {
  const text = String(value ?? "");
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function tableCsv(columns, rows) {
  return [columns, ...rows].map((row) => row.map(csvCell).join(",")).join("\n");
}
