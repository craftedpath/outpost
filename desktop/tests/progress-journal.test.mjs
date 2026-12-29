import assert from "node:assert/strict";
import test from "node:test";
import { createPiEventAdapter } from "../electron/ai/pi-events.mjs";
import {
  appendThought,
  buildProgressJournal,
  classifyProgressActivity,
  isThoughtPlaceholder,
  summarizeProgress,
} from "../src/progressJournal.js";

test("Pi thinking tokens stay out of the visible progress journal", () => {
  let thoughts = [];
  let thinking = "";
  const adapter = createPiEventAdapter({ onEvent(event) {
    if (event.type !== "thinking") return;
    thinking = event.text;
    thoughts = appendThought(thoughts, event.text);
  } });
  const update = (type, delta) => adapter.handle({
    type: "message_update", assistantMessageEvent: { type, delta },
  });
  adapter.handle({ type: "message_start", message: { role: "assistant" } });
  update("thinking_start");
  for (const delta of ["Earth", " ", "Wind", " &", " Fire", " (", "May", " 13", ",", " very", " very", " soon)"]) {
    update("thinking_delta", delta);
    const journal = buildProgressJournal({ thoughts, thinking, working: true });
    assert.deepEqual(journal, [{ kind: "status", text: "Thinking..." }]);
    assert.equal(journal.filter((entry) => entry.kind === "thought").length, 0);
  }
  assert.equal(thinking, "Earth Wind & Fire (May 13, very very soon)");
  assert.deepEqual(thoughts, [thinking]);
  update("thinking_end");
  update("thinking_start");
  update("thinking_delta", "Check ticket availability.");
  assert.equal(thoughts.length, 2);
  assert.equal(thoughts[1], "Check ticket availability.");
  adapter.handle({ type: "message_start", message: { role: "assistant" } });
  update("thinking_delta", "Compare venues.");
  assert.equal(thoughts[2], "Compare venues.");
  assert.equal(adapter.text(), "");
});

test("placeholder thinking is not kept as a journal thought", () => {
  assert.equal(isThoughtPlaceholder(""), true);
  assert.equal(isThoughtPlaceholder("Working…"), true);
  assert.equal(isThoughtPlaceholder("Orienting to the task…"), true);
  assert.equal(isThoughtPlaceholder("I will inspect the header contrast."), false);
  assert.deepEqual(appendThought([], "Working…"), []);
  assert.deepEqual(
    appendThought(["I will inspect the header"], "I will inspect the header contrast."),
    ["I will inspect the header contrast."],
  );
  assert.deepEqual(
    appendThought(["I will inspect the header contrast."], "Then I will edit styles.css."),
    ["I will inspect the header contrast.", "Then I will edit styles.css."],
  );
});

test("progress counts files, searches, and commands from activity labels", () => {
  assert.equal(classifyProgressActivity({ kind: "command", label: "Read file" }), "explore");
  assert.equal(classifyProgressActivity({ kind: "command", label: "Grep" }), "search");
  assert.equal(classifyProgressActivity({ kind: "command", label: "Edited file" }), "edit");
  assert.equal(classifyProgressActivity({ kind: "command", label: "Ran command" }), "command");
  assert.equal(classifyProgressActivity({ kind: "search", label: "Search the web" }), "search");
  assert.equal(classifyProgressActivity({ kind: "tool", name: "edit", label: "edit" }), "edit");
  assert.equal(classifyProgressActivity({ kind: "tool", name: "read", label: "read" }), "explore");
  assert.equal(classifyProgressActivity({ kind: "tool", name: "bash", label: "bash" }), "command");

  const summary = summarizeProgress([
    { id: "r1", kind: "command", label: "Read file", detail: "src/App.jsx" },
    { id: "r2", kind: "command", label: "Read file", detail: "src/styles.css" },
    { id: "g1", kind: "command", label: "Grep", detail: "activity-stack" },
    { id: "e1", kind: "command", label: "Edited file", detail: "src/styles.css" },
    { id: "c1", kind: "command", label: "Ran command", detail: "npm test" },
  ], { insertions: 89, working: true });

  assert.equal(summary.text, "Editing 1 file, explored 2 files, 1 search, ran 1 command");
  assert.equal(summary.insertions, 89);
});

test("the working journal shows counts and status without raw reasoning", () => {
  const entries = buildProgressJournal({
    thoughts: ["I will inspect the header contrast."],
    thinking: "Then I will accumulate the streamed reply.",
    activities: [
      { id: "r1", kind: "command", label: "Read file", detail: "src/App.jsx" },
      { id: "s1", kind: "search", label: "Search the web", detail: "orbit sdk" },
    ],
    working: true,
    insertions: 12,
  });

  assert.deepEqual(entries.map((entry) => entry.kind), ["summary", "status"]);
  assert.equal(entries[0].text, "Explored 1 file, 1 search");
  assert.equal(entries.at(-1).text, "Thinking...");
});

test("an idle journal omits the live Thinking line", () => {
  assert.deepEqual(buildProgressJournal({ thoughts: ["Done looking."], working: false }).map((entry) => entry.text), []);
});

test("long persisted reasoning never expands the journal", () => {
  const reasoning = "Internal browser deliberation. ".repeat(10000);
  assert.deepEqual(buildProgressJournal({ thoughts: [reasoning], thinking: reasoning, working: true }), [
    { kind: "status", text: "Thinking..." },
  ]);
});
