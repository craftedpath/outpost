import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const styles = await readFile(new URL("../src/styles.css", import.meta.url), "utf8");
const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");

function rule(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = styles.match(new RegExp(`${escaped} \\{[^}]*\\}`));
  return match ? match[0] : "";
}

test("message attachments cannot push the thread column with a wide screenshot", () => {
  const container = rule(".message-attachments");
  assert.match(container, /display: grid/);
  assert.match(container, /grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(container, /width: min\(680px, 86%\)/);

  const figure = rule(".message-attachments__image");
  assert.match(figure, /min-width: 0/);
  assert.match(figure, /max-width: 100%/);
  assert.match(figure, /overflow: hidden/);

  const img = rule(".message-attachments__image img");
  assert.match(img, /max-width: 100%/);
  assert.match(img, /max-height: 320px/);
  assert.match(img, /object-fit: contain/);
});

test("thread bubbles and markdown wrap long tokens instead of widening", () => {
  assert.match(rule(".message__bubble"), /overflow-wrap: anywhere/);
  assert.match(rule(".message__text"), /overflow-wrap: anywhere/);
  assert.match(styles, /\.message__table-wrap \{[^}]*overflow-x: auto/);
  assert.match(styles, /\.message__markdown pre \{[^}]*overflow-x: auto/);
});

test("wide markdown tables keep their width and scroll sideways inside their own box", () => {
  assert.match(rule(".message__markdown table"), /width: max-content/);
  assert.match(styles, /\.message__table-wrap \{[^}]*overscroll-behavior-x: contain/);
});

test("the thread rail hugs the left edge and hides when the chat area is narrow", () => {
  const rail = rule(".thread-rail");
  assert.match(rail, /left: 12px/);
  assert.match(styles, /@container workspace \(max-width: 852px\) \{ \.thread-rail \{ display: none; \} \}/);

  const track = rule(".thread-rail__track");
  assert.match(track, /height: 100%/);
  assert.match(styles, /\.thread-rail__track > :first-child \{ margin-top: auto; \}/);
  assert.match(styles, /\.thread-rail__track > :last-child \{ margin-bottom: auto; \}/);
});

test("the thread-rail QA fixture carries an oversized screenshot", () => {
  assert.match(app, /qaThreadRailBot\.messages\[12\]\.attachments/);
  assert.match(app, /2400/);
});
