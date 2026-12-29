import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { filterRows, isBigTable, isNumericColumn, nextSort, sortRows, tableCsv, tableData } from "../src/messageTable.js";

const text = (value) => ({ type: "text", value });
const el = (tagName, children = []) => ({ type: "element", tagName, properties: {}, children });

test("tableData reads columns and plain-text rows from the markdown table node", () => {
  const node = el("table", [
    el("thead", [el("tr", [el("th", [text("Term")]), el("th", [text("Cost")])])]),
    el("tbody", [
      el("tr", [el("td", [el("strong", [text("arc flash")])]), el("td", [text("$1,840.50")])]),
      el("tr", [el("td", [text("ppe ￰0￱ kit")])]),
    ]),
  ]);
  assert.deepEqual(tableData(node), { columns: ["Term", "Cost"], rows: [["arc flash", "$1,840.50"], ["ppe kit", ""]] });
});

test("a table is big past 8 rows or 5 columns", () => {
  assert.equal(isBigTable({ rows: 8, columns: 5 }), false);
  assert.equal(isBigTable({ rows: 9, columns: 2 }), true);
  assert.equal(isBigTable({ rows: 3, columns: 6 }), true);
});

test("numeric columns sort as numbers with empty cells last", () => {
  const rows = [["a", "$9.00"], ["b", "—"], ["c", "$1,200"], ["d", "12%"]];
  assert.equal(isNumericColumn(rows, 1), true);
  assert.equal(isNumericColumn(rows, 0), false);
  assert.deepEqual(sortRows(rows, { index: 1, direction: "desc" }, true).map((row) => row[0]), ["c", "d", "a", "b"]);
  assert.deepEqual(sortRows(rows, { index: 1, direction: "asc" }, true).map((row) => row[0]), ["a", "d", "c", "b"]);
});

test("header clicks cycle and Find matches every word", () => {
  assert.deepEqual(nextSort({ index: -1, direction: "" }, 2, true), { index: 2, direction: "desc" });
  assert.deepEqual(nextSort({ index: 2, direction: "desc" }, 2, true), { index: 2, direction: "asc" });
  assert.deepEqual(nextSort({ index: 2, direction: "asc" }, 2, true), { index: -1, direction: "" });
  assert.deepEqual(nextSort({ index: 2, direction: "asc" }, 0, false), { index: 0, direction: "asc" });
  assert.deepEqual(filterRows([["Arc flash", "Core"], ["PPE", "Long tail"]], "core arc"), [["Arc flash", "Core"]]);
});

test("CSV quotes cells with commas and quotes", () => {
  assert.equal(tableCsv(["A", "B"], [["1,200", 'say "hi"']]), 'A,B\n"1,200","say ""hi"""');
});

test("chat markdown tables render through MessageTable and inline canvas tables fill the reply", async () => {
  const messageText = await readFile(new URL("../src/MessageText.jsx", import.meta.url), "utf8");
  assert.match(messageText, /<MessageTable node=\{node\}/);
  const sdk = await readFile(new URL("../electron/canvases/canvas-sdk.jsx", import.meta.url), "utf8");
  assert.match(sdk, /\[data-canvas-inline\] \.outpost-table-wrap table\{width:100%/);
});
