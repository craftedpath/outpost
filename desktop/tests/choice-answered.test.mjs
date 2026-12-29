import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("an answered question shows Outpost's question, then the answer as a selected chip", async () => {
  const [app, component, styles] = await Promise.all([read("../src/App.jsx"), read("../src/ChoiceAnswered.jsx"), read("../src/styles.css")]);
  assert.match(app, /<ChoiceAnswered message=\{message\} \/>/, "the chat renders answered choices with ChoiceAnswered");
  assert.match(component, /message message--bot message--choice-question/, "the question stays as one of Outpost's messages");
  assert.match(component, /className=\{`choice-answer/, "the answer is a chip, not a typed bubble");
  assert.match(component, /message\.answeredAt/, "only a fresh answer animates");
  assert.match(styles, /\.choice-answer\.is-fresh \{ animation:/);
});
