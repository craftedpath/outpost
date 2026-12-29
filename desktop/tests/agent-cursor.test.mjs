import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { AGENT_RUN_SLOTS, agentRunLabel, createAgentRunSlots } from "../src/agentRunSlots.js";

const [designsSource, cursor, styles] = await Promise.all([
  readFile(new URL("../src/agentCursorDesigns.jsx", import.meta.url), "utf8"),
  readFile(new URL("../src/AgentCursor.jsx", import.meta.url), "utf8"),
  readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
]);
const designIds = [...designsSource.matchAll(/^\s{4}id: "([a-z-]+)",$/gm)].map((match) => match[1]);

test("cursor designs are unique, the default exists, and each has its styles", () => {
  assert.deepEqual(designIds, ["arrow", "tag", "mark", "beacon", "outline", "comet"]);
  const fallback = designsSource.match(/DEFAULT_AGENT_CURSOR_DESIGN = "([a-z-]+)"/)[1];
  assert.ok(designIds.includes(fallback));
  for (const id of designIds.filter((id) => id !== "arrow" && id !== "tag" && id !== "comet"))
    assert.match(styles, new RegExp(`\\.agent-cursor--${id} `), `${id} has its own styles`);
  assert.match(styles, /\.agent-cursor__tag \{/);
  assert.match(styles, /\.agent-cursor__trail \{/);
  assert.match(styles, /\.agent-cursor\.is-flip-x \.agent-cursor__tag/, "labels flip away from the right edge");
});

test("the cursor renders the chosen design and falls back to the default", () => {
  assert.match(cursor, /export function AgentCursor\(\{ subscribe, design = DEFAULT_AGENT_CURSOR_DESIGN, engaged, runClass = "", label \}\)/);
  assert.match(cursor, /agent-cursor--\$\{look\.id\}/);
  assert.match(designsSource, /\|\| AGENT_CURSOR_DESIGNS\.find\(\(design\) => design\.id === DEFAULT_AGENT_CURSOR_DESIGN\)/);
});

test("the default cursor is the name tag at 80% opacity", () => {
  assert.match(designsSource, /DEFAULT_AGENT_CURSOR_DESIGN = "tag"/);
  assert.match(styles, /--agent-cursor-opacity: \.8;/);
  assert.match(styles, /\.agent-cursor__arrow, \.agent-cursor__tag, \.agent-cursor__badge, \.agent-cursor__beacon \{ opacity: var\(--agent-cursor-opacity\); \}/);
});

test("during a run the cursor rests dimmed where it landed and fades only when the run lets go", () => {
  assert.match(cursor, /const hidden = pointer\.idle && !engaged;/);
  assert.match(cursor, /const resting = pointer\.idle && Boolean\(engaged\);/);
  assert.match(cursor, /hidden \? " is-idle" : resting \? " is-resting" : ""/);
  assert.match(styles, /\.agent-cursor\.is-resting \{ opacity: \.6; \}/);
});

test("live runs get different colors, keep them across panes, and free them when they end", () => {
  const slots = createAgentRunSlots();
  const a = slots.retain("run-a");
  const b = slots.retain("run-b");
  const aAgain = slots.retain("run-a");
  assert.deepEqual([a.slot, b.slot, aAgain.slot], [1, 2, 1], "a second pane showing run A gets the same color");
  assert.equal(slots.live(), 2);
  a.release();
  assert.equal(slots.retain("run-c").slot, 3, "run A still holds slot 1 while one pane shows it");
  aAgain.release();
  assert.equal(slots.retain("run-d").slot, 1, "a finished run's color goes to the next run");
  assert.equal(slots.retain("").slot, 0, "no run, no color");
});

test("a fifth live run repeats a color but not the one started just before it", () => {
  const slots = createAgentRunSlots();
  const held = ["a", "b", "c", "d"].map((id) => slots.retain(id).slot);
  assert.deepEqual(held, [1, 2, 3, 4]);
  assert.equal(AGENT_RUN_SLOTS, 4);
  assert.equal(slots.retain("e").slot, 1);
});

test("runs are named by number only when several share the browser", () => {
  assert.equal(agentRunLabel(1, 1), "Outpost");
  assert.equal(agentRunLabel(2, 3), "Outpost 2");
  assert.equal(agentRunLabel(0, 3), "Outpost");
});

test("the browser panel colors its cursor, frame and banner by run", async () => {
  const panel = await readFile(new URL("../src/CodeBrowserPanel.jsx", import.meta.url), "utf8");
  assert.match(panel, /const agentRun = useAgentRunSlot\(agentRunId\);/);
  assert.match(panel, /<AgentUsePill state=\{agentState\} runClass=\{agentRun\.className\} label=\{agentRun\.label\}/);
  assert.match(panel, /<AgentCursor subscribe=\{guestPointer\} engaged=\{Boolean\(agentRunId\)\} runClass=\{agentRun\.className\} label=\{agentRun\.label\} \/>/);
  assert.match(panel, /<AgentUseVeil state=\{agentState\} runClass=\{agentRun\.className\} \/>/);
  for (const slot of [1, 2, 3, 4]) assert.match(styles, new RegExp(`\\.agent-run--slot-${slot} \\{ --agent-run-color: var\\(--agent-run-${slot}(?:, [^;]+)?\\); --agent-run-ink: var\\(--agent-run-${slot}-ink(?:, [^;]+)?\\); \\}`), `run ${slot} takes its color from the accent setting`);
  for (const slot of [2, 3, 4]) assert.match(styles, new RegExp(`--agent-run-${slot}: #[0-9a-f]{3,6};[\\s\\S]*--agent-run-${slot}-ink: #[0-9a-f]{3,6};`), `run ${slot} has a :root default before the accent loads`);
  assert.match(cursor, /<look\.Glyph label=\{label\} \/>/, "the name tag shows the run's name");
});

test("a tab's agent dot wears the color of the run using it", async () => {
  const slots = createAgentRunSlots();
  const first = slots.retain("run-a");
  slots.retain("run-b");
  assert.equal(slots.slotOf("run-b"), 2, "the tab strip reads the slot the browser panel holds");
  assert.equal(slots.slotOf("run-c"), 0, "a run no panel shows has no color yet");
  first.release();
  assert.equal(slots.slotOf("run-a"), 0);

  const [tabs, app, source] = await Promise.all([
    readFile(new URL("../src/CodePaneTabs.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/agentRunSlots.js", import.meta.url), "utf8"),
  ]);
  assert.match(tabs, /\$\{agentUsing && agentRunClasses\[tab\] \? ` \$\{agentRunClasses\[tab\]\}` : ""\}/, "the tab carries its run's color class");
  assert.match(app, /const paneAgentRunClasses = useAgentRunTabClasses\(/);
  assert.match(app, /agentRunClasses=\{paneAgentRunClasses\}/);
  assert.match(source, /export function useAgentRunTabClasses\(runsByTab, registry = appSlots\)/);
  assert.match(styles, /\.agent-cursor-icon__dot \{ fill: var\(--agent-run-color, var\(--accent\)\);/, "the dot takes the run color, or the accent outside a run");
  assert.match(styles, /\.code-pane-tab__icon::after \{[^}]*border: 1\.5px solid var\(--agent-run-color, var\(--accent\)\);/, "and so does the ripple when a run claims the tab");
});
