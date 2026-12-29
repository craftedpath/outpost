import test from "node:test";
import assert from "node:assert/strict";
import { marked } from "marked";
import { chatBlock, replyTurn } from "../src/lib/chatBlocks.ts";
import { chartData, formatValue, parseCanvas } from "../src/lib/inlineCanvas.ts";

const block = markdown => chatBlock(marked.lexer(markdown).find(token => token.type === "code"));

test("reply fences use the desktop choices and wait for the closing marker", () => {
  const source = '~~~~RePlY\n- "Go ahead"\nGO AHEAD\n\n2. Wait\n' + "x".repeat(501) + "\nThird\nFourth\nFifth";
  assert.deepEqual(block(source + "\n~~~~\n\nAfter"), {
    kind: "reply", options: ["Go ahead", "Wait", "Third", "Fourth"], complete: true,
  });
  assert.equal(block(source).complete, false);
  assert.equal(block(source + "\n~~~").complete, false);
  assert.equal(block("```reply\n\n```"), null);
  assert.equal(block("```tsx\n<BarChart />\n```"), null);
  assert.equal(block("````md\n```reply\nNext\n```\n````"), null);
});

test("only the latest turn offers replies, blocked during runs and prompts", () => {
  const user = { kind: "user" };
  const assistant = { kind: "assistant", work: {} };
  const thread = { status: "idle", running: false, messages: [assistant, user, assistant, { kind: "notice" }] };
  assert.deepEqual(replyTurn(thread), { start: 2, waiting: false });
  assert.equal(replyTurn({ ...thread, messages: [...thread.messages, user] }).start, 4);
  assert.equal(replyTurn({ ...thread, running: true }).waiting, true);
  assert.equal(replyTurn({ ...thread, queue: { locked: true } }).waiting, true);
  assert.equal(replyTurn({ ...thread, messages: [{ kind: "prompt", state: "pending" }] }).waiting, true);
  assert.equal(replyTurn(null).waiting, true);
});

test("marked keeps inline canvas data between surrounding paragraphs, including adjacent elements", () => {
  const source = '<Grid columns={2}><Stat label="Visits" value={3000} /><Stat label="Rate" format="percent" value={0.12} /></Grid>\n<DonutChart data={[{label:"A", value:10}]} />';
  const open = "Before\n\n```canvas\n" + source;
  assert.equal(block(open).complete, false);
  const tokens = marked.lexer(open + "\n```\n\nAfter").filter(t => t.type !== "space");
  assert.deepEqual(tokens.map(t => t.type), ["paragraph", "code", "paragraph"]);
  assert.deepEqual(chatBlock(tokens[1]), { kind: "canvas", complete: true });
  const [grid, donut] = parseCanvas(tokens[1].text);
  assert.equal(grid.children[1].props.value, 0.12);
  assert.equal(donut.props.data[0].label, "A");
  assert.equal(formatValue(0.12, "percent"), "12%");
  assert.equal(formatValue(3000, "currency"), "$3,000");
});

test("canvas parsing accepts only static JSX and never runs expressions", () => {
  for (const source of [
    '<Stat value={globalThis.outpostTest = true} />', '<Stat value={fn()} />', '<Stat {...props} />',
    '<BarList data={[{get value(){return 1}}]} />', '<script />', '<LineChart', '<Grid><Missing /></Grid>',
  ]) assert.equal(parseCanvas(source), null);
  assert.equal(globalThis.outpostTest, undefined);
});

test("stacks grow separately around zero and grouped bars reset for each series", () => {
  const [node] = parseCanvas('<BarChart horizontal stacked categories={["A","B"]} series={[{name:"One",data:[2,-4]},{name:"Two",data:[3,-1]},{name:"Three",data:[-3,1]}]} />');
  const result = chartData(node);
  assert.ok(result.min <= -5 && result.max >= 5);
  assert.ok(result.ticks.includes(0));
  assert.deepEqual(result.groups[1].points[1], { start: -4, end: -5, value: -1 });
  assert.equal(result.groups[2].points[0].start, 0);
  node.props.stacked = false;
  assert.equal(chartData(node).groups[1].points[1].start, 0);
  node.props.series[0].data.pop();
  assert.throws(() => chartData(node));
});
