import assert from "node:assert/strict";
import test from "node:test";
import {
  INLINE_CANVAS_REPAIR_INSTRUCTIONS,
  inlineCanvasRepairPrompt,
  repairInlineCanvases,
  repairedCanvasSource,
} from "../electron/canvases/inline-canvas-repair.mjs";
import { canvasBlocks, indentCanvasSource, replaceCanvasBlocks } from "../src/markdownInlineCanvas.js";
import { createWorkMessage, reviseRunReply, updateWorkTranscript } from "../src/workTranscript.js";

const GOOD = '<Stat label="Leads" value={182} goodDirection="up" />';
const BROKEN = '<Stat label="Leads" value={182} goodDirection="sideways" />';
const FIXED = '<Stat label="Leads" value={182} goodDirection="up" />';

function reply(...blocks) {
  return ["Leads are up.", ...blocks.map((block) => `\`\`\`canvas\n${block}\n\`\`\``), "That is the headline."].join("\n\n");
}

test("canvasBlocks finds closed canvas fences and skips open ones and code inside other fences", () => {
  const text = [
    "Intro",
    "```canvas",
    GOOD,
    "```",
    "````md",
    "```canvas",
    "<Stat label=\"Example\" value={1} />",
    "```",
    "````",
    "- In a list:",
    "",
    "  ```canvas",
    "  <Grid columns={2}>",
    "    <Stat label=\"A\" value={1} />",
    "  </Grid>",
    "  ```",
    "```canvas",
    "<Stat label=\"Still streaming\"",
  ].join("\n");
  const blocks = canvasBlocks(text);
  assert.equal(blocks.length, 2);
  assert.deepEqual(blocks[0], { raw: GOOD, source: GOOD, indent: "" });
  assert.equal(blocks[1].indent, "  ");
  assert.equal(blocks[1].source, "<Grid columns={2}>\n  <Stat label=\"A\" value={1} />\n</Grid>");
  assert.equal(indentCanvasSource(blocks[1].source, blocks[1].indent), blocks[1].raw);
});

test("replaceCanvasBlocks swaps every copy of a block body and ignores malformed pairs", () => {
  const text = reply(BROKEN, BROKEN);
  const next = replaceCanvasBlocks(text, [{ from: BROKEN, to: FIXED }, { from: "", to: "x" }, null].filter(Boolean));
  assert.equal(next, reply(FIXED, FIXED));
});

test("repairedCanvasSource reads the fenced answer or the bare answer", () => {
  assert.equal(repairedCanvasSource(`Here you go:\n\`\`\`canvas\n${FIXED}\n\`\`\`\n`), FIXED);
  assert.equal(repairedCanvasSource(`  ${FIXED}  `), FIXED);
});

test("the repair prompt carries the block, its errors, and the declarations", () => {
  const prompt = inlineCanvasRepairPrompt({ source: BROKEN, errors: ["1:44 Type '\"sideways\"' is not assignable to type 'GoodDirection'."], declarations: "export function Stat(props: { label: string }): any;" });
  assert.match(prompt, /goodDirection="sideways"/);
  assert.match(prompt, /not assignable to type 'GoodDirection'/);
  assert.match(prompt, /export function Stat/);
  assert.match(INLINE_CANVAS_REPAIR_INSTRUCTIONS, /only the corrected JSX/);
});

test("a reply with passing blocks is left alone and never calls the model", async () => {
  let calls = 0;
  const phases = [];
  const result = await repairInlineCanvases({
    text: reply(GOOD),
    check: async () => ({ ok: true, errors: [] }),
    complete: async () => { calls += 1; return ""; },
    onPhase: (phase) => phases.push(phase),
  });
  assert.equal(calls, 0);
  assert.deepEqual(result.replacements, []);
  assert.equal(result.text, reply(GOOD));
  assert.deepEqual(phases, ["Checking canvas"]);
});

test("a failing block is fixed once, rechecked, and swapped into the reply", async () => {
  const checked = [];
  const prompts = [];
  const result = await repairInlineCanvases({
    text: reply(GOOD, BROKEN),
    check: async (source) => {
      checked.push(source);
      return source.includes("sideways") ? { ok: false, errors: ["goodDirection must be up or down"] } : { ok: true, errors: [] };
    },
    complete: async ({ prompt, instructions }) => {
      prompts.push({ prompt, instructions });
      return `\`\`\`canvas\n${FIXED}\n\`\`\``;
    },
    declarationsFor: (source) => (source.includes("<Stat") ? "export function Stat(props: { label: string }): any;" : ""),
  });
  assert.equal(prompts.length, 1, "only the failing block goes to the model");
  assert.match(prompts[0].prompt, /goodDirection must be up or down/);
  assert.match(prompts[0].prompt, /export function Stat/);
  assert.deepEqual(checked, [GOOD, BROKEN, FIXED], "the fix is checked before it is used");
  assert.deepEqual(result.replacements, [{ from: BROKEN, to: FIXED }]);
  assert.equal(result.text, reply(GOOD, FIXED));
  assert.deepEqual(result.failures, []);
});

test("a fix that still fails, a model error, or no model leaves the block and reports it", async () => {
  const failing = async (source) => ({ ok: !source.includes("sideways") && !source.includes("still"), errors: ["bad"] });
  const stillBroken = await repairInlineCanvases({ text: reply(BROKEN), check: failing, complete: async () => '<Stat label="still" />' });
  assert.deepEqual(stillBroken.replacements, []);
  assert.equal(stillBroken.failures.length, 1);
  assert.equal(stillBroken.text, reply(BROKEN));

  const modelError = await repairInlineCanvases({ text: reply(BROKEN), check: failing, complete: async () => { throw new Error("offline"); } });
  assert.deepEqual(modelError.replacements, []);
  assert.equal(modelError.failures.length, 1);

  const noModel = await repairInlineCanvases({ text: reply(BROKEN), check: failing, complete: null });
  assert.equal(noModel.failures.length, 1);
});

test("the same broken block twice is repaired once", async () => {
  let calls = 0;
  const result = await repairInlineCanvases({
    text: reply(BROKEN, BROKEN),
    check: async (source) => ({ ok: !source.includes("sideways"), errors: ["bad"] }),
    complete: async () => { calls += 1; return FIXED; },
  });
  assert.equal(calls, 1);
  assert.equal(result.text, reply(FIXED, FIXED));
});

test("a stopped run skips the remaining checks", async () => {
  const controller = new AbortController();
  controller.abort();
  let checks = 0;
  const result = await repairInlineCanvases({ text: reply(BROKEN), check: async () => { checks += 1; return { ok: false, errors: [] }; }, signal: controller.signal });
  assert.equal(checks, 0);
  assert.deepEqual(result.replacements, []);
});

test("a revision updates the reply text, the streamed text, and each utterance of the run", () => {
  const runId = "run-1";
  const message = createWorkMessage(runId, 1000);
  const text = reply(BROKEN);
  const conversation = {
    messages: [
      { id: "user-1", author: "user", text: "How are leads?" },
      {
        ...message,
        text,
        streamText: text,
        work: { ...message.work, items: [{ id: "a", type: "message", phase: "final", text }, { id: "t", type: "tool", label: "Read file" }] },
      },
      { id: "other", author: "bot", runId: "run-2", text },
    ],
  };
  const next = updateWorkTranscript(conversation, { runId, type: "run.reply.revised", replacements: [{ from: BROKEN, to: FIXED }] });
  const revised = next.messages[1];
  assert.equal(revised.text, reply(FIXED));
  assert.equal(revised.streamText, reply(FIXED));
  assert.equal(revised.work.items[0].text, reply(FIXED));
  assert.deepEqual(revised.work.items[1], { id: "t", type: "tool", label: "Read file" });
  assert.equal(next.messages[0], conversation.messages[0], "the user's message is untouched");
  assert.equal(next.messages[2].text, text, "another run's reply is untouched");
  assert.equal(reviseRunReply(conversation, runId, []), conversation);
});
