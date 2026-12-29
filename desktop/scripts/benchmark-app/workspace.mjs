import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createCodebaseRecord } from "../../src/codebases.js";
import { completeSetup } from "../../src/onboarding.js";
import { createWorkMessage } from "../../src/workTranscript.js";
import { createWorkspaceStateStore } from "../../electron/workspace/workspace-state-store.mjs";

/** Made-up chats, the same on every run, so two benchmark results compare like with like. */
export const BENCHMARK_BOT_ID = "benchmark-codebase";
export const BENCHMARK_RUN_ID = "benchmark-run";
export const LONG_CHAT_TITLE = "Long chat";
export const CHAT_COUNT = 30;
const LONG_CHAT_TURNS = 200;
const CHAT_TURNS = 12;
const TOOLS_PER_TURN = 10;

const PARAGRAPH = "The sidebar reads its rows from the saved workspace, then sorts pinned threads first. ";
const REPLY = [
  "## What changed",
  "",
  PARAGRAPH.repeat(3),
  "",
  "- `src/sidebar.js` sorts once per update instead of once per row",
  "- The **selected row** keeps its place when a run finishes",
  "",
  "```js",
  "export function sortThreads(threads) {",
  "  return [...threads].sort((left, right) => right.updatedAt - left.updatedAt);",
  "}",
  "```",
  "",
  PARAGRAPH.repeat(2),
].join("\n");

export const chatTitle = (index) => `Chat ${String(index + 1).padStart(2, "0")}`;
/** The last words of a chat, which are in the page once that chat has opened. */
export const chatEnding = (title) => `${title} is finished.`;

function toolItem(id, startedAt) {
  return { id, type: "tool", kind: "command", label: "Run the sidebar tests", detail: "node --test tests/sidebar.test.mjs", status: "completed", startedAt };
}

export function chatMessages(title, turns, now) {
  const start = now - turns * 60_000;
  return Array.from({ length: turns }, (_, turn) => {
    const at = start + turn * 60_000;
    const runId = `${title}-${turn}`;
    const text = turn === turns - 1 ? `${REPLY}\n\n${chatEnding(title)}` : REPLY;
    const reply = createWorkMessage(runId, at);
    return [
      { id: `${runId}-user`, author: "user", text: `Step ${turn + 1}: tidy the sidebar order`, createdAt: new Date(at).toISOString() },
      {
        ...reply,
        text,
        createdAt: new Date(at + 30_000).toISOString(),
        work: {
          ...reply.work,
          status: "completed",
          endedAt: at + 30_000,
          items: [
            ...Array.from({ length: TOOLS_PER_TURN }, (_, tool) => toolItem(`${runId}-tool-${tool}`, at)),
            { id: `${runId}-final`, type: "message", phase: "final", text, startedAt: at },
          ],
        },
      },
    ];
  }).flat();
}

/** @param {{ folder: string, running?: boolean, now?: number }} options `running` leaves the open thread mid-run. */
export function benchmarkState({ folder, running = false, now = Date.now() }) {
  const parked = (id, title, turns, order) => {
    const messages = chatMessages(title, turns, now - order * 3_600_000);
    return { id, archivedAt: messages.at(-1).createdAt, chatTitle: title, chatTitleSource: "user", messages, lastReadMessageId: messages.at(-1).id };
  };
  const messages = chatMessages("Open chat", 2, now);
  if (running) {
    messages.push(
      { id: "benchmark-run-user", author: "user", text: "Tidy the sidebar order", runId: BENCHMARK_RUN_ID, createdAt: new Date(now).toISOString() },
      createWorkMessage(BENCHMARK_RUN_ID, now),
    );
  }
  const codebase = createCodebaseRecord(folder, { createTeammateRecord: (record) => record, id: BENCHMARK_BOT_ID, notifications: false, now });
  return {
    bots: [{
      ...codebase,
      status: running ? "working" : "idle",
      runId: running ? BENCHMARK_RUN_ID : null,
      chatTitle: "Open chat",
      chatTitleSource: "user",
      messages,
      lastReadMessageId: messages.at(-1).id,
      previousChats: [
        parked("benchmark-long", LONG_CHAT_TITLE, LONG_CHAT_TURNS, 1),
        ...Array.from({ length: CHAT_COUNT }, (_, index) => parked(`benchmark-chat-${index}`, chatTitle(index), CHAT_TURNS, index + 2)),
      ],
      chatArchives: [],
    }],
    selectedId: BENCHMARK_BOT_ID,
    approvals: [],
    preferences: { appMode: "code", lastCodebaseId: BENCHMARK_BOT_ID, notifyCompleted: false, notifyNeedsInput: false, playCompletionSound: false, setup: completeSetup(null, {}) },
  };
}

/** Writes the scratch workspace with the app's own store, so it is always in the current format. */
export function writeBenchmarkWorkspace({ profile, folder, running }) {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "README.md"), "# Benchmark folder\n");
  createWorkspaceStateStore({ directory: join(profile, "workspace-state") }).save(benchmarkState({ folder, running }));
}

const STEPS_PER_TOOL = 20;
const STREAM = `${REPLY}\n\n`.repeat(20);

/**
 * The scripted run's events for one 50 ms step: about 240 characters a second
 * of reply text, with a tool call starting and finishing every second.
 */
export function runEventsAt(step) {
  const base = { runId: BENCHMARK_RUN_ID, botId: BENCHMARK_BOT_ID };
  const text = STREAM.slice(0, (step + 1) * 12);
  const events = [
    { ...base, type: "run.item", item: { id: "benchmark-reply", type: "message", phase: "final", text } },
    { ...base, type: "agent.message", text, status: "item.updated" },
  ];
  const position = step % STEPS_PER_TOOL;
  if (position === 0 || position === STEPS_PER_TOOL / 2) {
    const id = `benchmark-tool-${Math.floor(step / STEPS_PER_TOOL)}`;
    events.push({ ...base, type: "activity", activity: { ...toolItem(id), status: position === 0 ? "in_progress" : "completed" } });
  }
  return events;
}
