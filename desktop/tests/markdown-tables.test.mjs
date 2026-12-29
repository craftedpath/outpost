import test from "node:test";
import assert from "node:assert/strict";
import { normalizeMarkdownTables } from "../src/markdownTables.js";

test("leaves well-formed GFM tables unchanged", () => {
  const markdown = [
    "| Agent | Name |",
    "| ---- | ---- |",
    "| Incident Commander | **Dispatcher** |",
    "| Reliability Guard | **Sentry** |",
  ].join("\n");
  assert.equal(normalizeMarkdownTables(markdown), markdown);
});

test("recovers a table smashed onto one line", () => {
  const smashed = "| Agent | Single-word name | | |----|----------| | Incident Commander | **Dispatcher** | | Reliability Guard | **Sentry** |";
  assert.equal(
    normalizeMarkdownTables(smashed),
    [
      "| Agent | Single-word name |",
      "| ---- | ---------- |",
      "| Incident Commander | **Dispatcher** |",
      "| Reliability Guard | **Sentry** |",
    ].join("\n"),
  );
});

test("recovers a table collapsed without extra spaces between rows", () => {
  const smashed = "| Agent | Name ||----|----|| Incident Commander | **Dispatcher** |";
  assert.equal(
    normalizeMarkdownTables(smashed),
    [
      "| Agent | Name |",
      "| ---- | ---- |",
      "| Incident Commander | **Dispatcher** |",
    ].join("\n"),
  );
});

test("keeps surrounding prose and in-cell emphasis", () => {
  const smashed = "Roster: | Agent | Name | |---|---| | Reliability Guard | **Sentry** | Done.";
  assert.equal(
    normalizeMarkdownTables(smashed),
    [
      "Roster:",
      "| Agent | Name |",
      "| --- | --- |",
      "| Reliability Guard | **Sentry** |",
      "Done.",
    ].join("\n"),
  );
});

test("does not rewrite tables inside fenced code", () => {
  const markdown = "```\n| Agent | Name | |---|---| | A | B |\n```";
  assert.equal(normalizeMarkdownTables(markdown), markdown);
});

test("leaves non-table pipes alone", () => {
  assert.equal(normalizeMarkdownTables("Use `|` in the filter."), "Use `|` in the filter.");
  assert.equal(normalizeMarkdownTables(""), "");
});
