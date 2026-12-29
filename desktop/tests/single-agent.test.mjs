import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import {
  createTeammateToolRuntime,
  OUTPOST_TEAMMATE_TOOLS,
  SINGLE_AGENT_INSTRUCTIONS,
  TEAMWORK_TOOL_NAMES,
  workspaceToolInstructions,
} from "../electron/workspace/teammate-tools.mjs";
import { requestTeamworkEnabled, workspaceSessionFromRequest } from "../electron/workspace/workspace-runtime.mjs";
import { PRIMARY_AGENT_DEFAULTS, PRIMARY_AGENT_ROLE } from "../src/primaryAgent.js";
import {
  clearWorkSession,
  failWorkSession,
  reconcileWorkSessions,
  startWorkSession,
  workSessionKey,
  workSessionLabel,
  workSessionPrompt,
} from "../src/workSessions.js";

const outpost = { ...PRIMARY_AGENT_DEFAULTS, workspaceRole: PRIMARY_AGENT_ROLE, notifications: true };
const helper = { id: "helper", name: "Helper", title: "Research", role: "Looks things up.", color: "#f2a337", shape: "round", notifications: true };
const todo = { id: "rec-1", providerId: "orbit", title: "Send the Q3 invoice", database: { id: "db-work", slug: "work" } };

test("the built-in agent is Outpost and works Todos directly", () => {
  assert.equal(PRIMARY_AGENT_DEFAULTS.name, "Outpost");
  assert.match(PRIMARY_AGENT_DEFAULTS.role, /Work the user's Todos and Projects directly/);
  assert.doesNotMatch(PRIMARY_AGENT_DEFAULTS.role, /Only create additional teammates/);
});

test("teamwork tools disappear when additional teammates are off", async () => {
  const runtime = createTeammateToolRuntime({ teammates: [outpost], requestedByBotId: outpost.id, teamworkEnabled: false });
  const names = runtime.tools.map((tool) => tool.name);
  for (const name of TEAMWORK_TOOL_NAMES) {
    assert.ok(!names.includes(name), `${name} should be hidden`);
    assert.ok(OUTPOST_TEAMMATE_TOOLS.some((tool) => tool.name === name), `${name} still exists in the full catalog`);
  }
  assert.ok(names.includes("list_teammates"));
  assert.ok(!names.includes("update_teammate"));
  assert.ok(!names.includes("delete_teammate"));
  assert.ok(names.includes("ask_user"));
  await assert.rejects(() => runtime.executeTool("create_teammate", { name: "Scout", role: "Finds leads" }), /Outpost has one agent/);
  await assert.rejects(() => runtime.executeTool("update_teammate", { name: "Scout" }), /Outpost has one agent/);
  await assert.rejects(() => runtime.executeTool("handoff_to_teammate", { teammate_name: "Helper", brief: "Look this up" }), /Outpost has one agent/);
});

test("teamwork tools stay available by default and when enabled", () => {
  const byDefault = createTeammateToolRuntime({ teammates: [outpost, helper], requestedByBotId: outpost.id });
  assert.equal(byDefault.tools.length, OUTPOST_TEAMMATE_TOOLS.length);
  const session = workspaceSessionFromRequest({ teammates: [outpost, helper], botId: outpost.id, teamworkEnabled: true }, () => {}, []);
  assert.ok(session.tools.some((tool) => tool.name === "handoff_to_teammate"));
  assert.ok(!session.tools.some((tool) => ["handoff_to_team", "complete_team_handoff"].includes(tool.name)));
});

test("run requests carry the teamwork flag into the workspace session", () => {
  assert.equal(requestTeamworkEnabled({}), true);
  assert.equal(requestTeamworkEnabled({ teamworkEnabled: true }), true);
  assert.equal(requestTeamworkEnabled({ teamworkEnabled: false }), false);
  const session = workspaceSessionFromRequest({ teammates: [outpost], botId: outpost.id, teamworkEnabled: false }, () => {}, []);
  assert.ok(!session.tools.some((tool) => tool.name === "create_teammate"));
});

test("single-agent instructions replace the handoff instructions", () => {
  const single = workspaceToolInstructions([], { teamworkEnabled: false });
  assert.ok(single.includes(SINGLE_AGENT_INSTRUCTIONS));
  assert.doesNotMatch(single, /Use handoff_to_teammate to give one teammate/);
  assert.doesNotMatch(single, /handoff_to_team\b|complete_team_handoff|workroom/);
  assert.doesNotMatch(single, /list_teammates, create_teammate, update_teammate/);
  assert.doesNotMatch(single, /list_teammates, update_teammate/);
  assert.match(single, /list_teammates, list_routines/);
  assert.doesNotMatch(single, /Use update_teammate to change your own name/);
  assert.match(single, /not a roster of other agents/);
  assert.match(single, /works them directly/);

  const team = workspaceToolInstructions([]);
  assert.match(team, /Use handoff_to_teammate to give one teammate/);
  assert.doesNotMatch(team, /handoff_to_team\b|complete_team_handoff|workroom/);
  assert.match(team, /list_teammates, create_teammate, update_teammate/);
  assert.doesNotMatch(team, /create_teammate, update_teammate, delete_teammate, and handoff_to_teammate are unavailable/);
});

test("work sessions follow the agent from queued to done", () => {
  assert.equal(workSessionKey(todo), "orbit:rec-1");
  assert.equal(workSessionKey({ id: "x" }), "x");
  assert.equal(workSessionKey(null), "");
  assert.match(workSessionPrompt(todo, { name: "Acme" }), /Handle "Send the Q3 invoice" in Acme/);
  assert.match(workSessionPrompt({}, null), /Review this workspace record/);

  let sessions = startWorkSession({}, todo, { botId: outpost.id, messageId: "msg-1", queued: true, now: 10 });
  assert.equal(sessions["orbit:rec-1"].status, "queued");
  assert.equal(workSessionLabel("queued"), "Queued");

  const queuedBot = { id: outpost.id, status: "working", messageQueue: [{ id: "msg-1" }] };
  assert.equal(reconcileWorkSessions(sessions, [queuedBot], 11), sessions, "unchanged sessions keep identity");

  const workingBot = { id: outpost.id, status: "working", messageQueue: [] };
  sessions = reconcileWorkSessions(sessions, [workingBot], 12);
  assert.equal(sessions["orbit:rec-1"].status, "working");
  assert.equal(sessions["orbit:rec-1"].updatedAt, 12);

  sessions = reconcileWorkSessions(sessions, [{ ...workingBot, status: "needs-input" }], 13);
  assert.equal(sessions["orbit:rec-1"].status, "needs-input");
  assert.equal(workSessionLabel("needs-input"), "Needs input");

  sessions = reconcileWorkSessions(sessions, [{ ...workingBot, status: "idle" }], 14);
  assert.equal(sessions["orbit:rec-1"].status, "done");
  assert.equal(workSessionLabel("done"), "Done");

  sessions = reconcileWorkSessions(sessions, [{ ...workingBot, status: "idle" }], 15);
  assert.equal(sessions["orbit:rec-1"].status, "done", "done sessions stay done");
  assert.deepEqual(reconcileWorkSessions(sessions, [], 16), {}, "sessions drop when the agent is gone");
  assert.deepEqual(clearWorkSession(sessions, todo), {});
});

test("a failed or stopped run marks the session and keeps it from becoming done", () => {
  let sessions = startWorkSession({}, todo, { botId: outpost.id, messageId: "msg-2", now: 1 });
  assert.equal(sessions["orbit:rec-1"].status, "working");
  sessions = failWorkSession(sessions, "orbit:rec-1", 2);
  assert.equal(sessions["orbit:rec-1"].status, "failed");
  assert.equal(workSessionLabel("failed"), "Stopped");
  const settled = reconcileWorkSessions(sessions, [{ id: outpost.id, status: "idle", messageQueue: [] }], 3);
  assert.equal(settled["orbit:rec-1"].status, "failed");
  assert.equal(failWorkSession(sessions, "missing"), sessions);
});

test("the app delegates Work rows straight to Outpost and has no extra-teammate door", async () => {
  const [app, views, settings, styles, palette] = await Promise.all([
    readFile(new URL("../src/App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/WorkspaceProviderViews.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/AppSettingsModal.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
    readFile(new URL("../src/CommandPalette.jsx", import.meta.url), "utf8"),
  ]);

  assert.doesNotMatch(app, /advancedTeammates: false/);
  assert.doesNotMatch(app, /preferences\.advancedTeammates/);
  assert.match(app, /dropExtraWorkTeammates\(ensurePrimaryAgent/);
  assert.match(app, /const primaryAgent = teammateConversations\.find\(isPrimaryAgent\)/);
  assert.match(app, /const teamworkEnabled = false/);
  assert.match(app, /const singleAgentSidebar = true/);
  assert.match(app, /teamworkEnabled: false/, "runs never enable extra teammates");
  assert.match(app, /setWorkSessions\(\(current\) => reconcileWorkSessions\(current, bots\)\)/);
  assert.match(app, /function beginWorkspaceWork\(item\)[\s\S]*startWorkSession\(sessions, item, \{ botId: agent\.id, messageId: message\.id, queued \}\)[\s\S]*startMessageRun\(agent, message\);/);
  assert.doesNotMatch(app, /function beginWorkspaceWork\(item\)[\s\S]{0,1600}setDraft\(prompt\)/);
  assert.match(app, /failWorkSession\(sessions, failedWorkKey\)/);
  assert.doesNotMatch(app, /sidebar-new-menu|setCreateOpen|function createBot/);
  assert.doesNotMatch(app, /sidebar-rail sidebar-agent/, "Agent is a place in the sidebar picker, not a rail row");
  assert.match(app, /\{renderCodebaseRow\(primaryAgent, \{ menu: true \}\)\}/, "the picker lists Agent first");
  assert.doesNotMatch(app, /sidebar-primary-agent/);
  assert.match(app, /<ChatHistoryMenu[\s\S]*threads=\{sidebarThreadList\(selected\)\}[\s\S]*decorateThreads=\{\(items\) => withLivePaneFlags\(items, isCodebase\(selected\) \? codePanes : \{\}, selected\.id, codeSessionScope\)\}[\s\S]*onOpenThread=\{\(threadId\) => openParkedBotChat\(selected\.id, threadId\)\}/);
  assert.match(app, /const singleAgentSettings = isPrimaryAgent\(selected\);/);
  assert.match(app, /\{!isGroupConversation\(selected\) && !singleAgentSettings && \([\s\S]{0,200}onClick=\{toggleSettingsInspector\}/, "no per-agent settings gear in single-agent mode");
  assert.match(app, /function openSettingsInspector\(\) \{\s*if \(singleAgentSettings\) \{\s*openAppSettings\("agents"\);/);
  assert.doesNotMatch(app, /<MemoryEntries connected/, "memory lives in App Settings, not the agent inspector");
  assert.doesNotMatch(app, /sidebar-agent[\s\S]{0,400}onContextMenu/, "the Agent rail has no roster context menu");
  assert.match(app, /archives=\{selected\.chatArchives \|\| \[\]\}[\s\S]*onRestoreArchive=\{\(archiveId\) => restoreBotChat\(selected\.id, archiveId\)\}/);
  assert.match(app, /const runSkillAccess = \(bot\) => \(isCodebase\(bot\) \|\| \(!teamworkEnabled && isPrimaryAgent\(bot\)\)/);
  assert.match(settings, /activeSection === "memory"[\s\S]{0,400}<MemoryEntries connected=\{workspaceConnected\} \/>/, "memory has its own Settings section");
  assert.match(settings, /Project memory<\/SettingsGroupHeading>\s*<RecordMemoryIndex connected=\{workspaceConnected\} \/>/, "Settings lists the Projects that have their own memory");
  const recordIndex = await readFile(new URL("../src/RecordMemoryIndex.jsx", import.meta.url), "utf8");
  assert.match(recordIndex, /result\?\.recordMemoryIndex/, "the list comes from the index every run already loads");
  assert.match(recordIndex, /<RecordMemoryDialog[\s\S]*recordId=\{open\.recordId\}/, "a Project opens its own entries in the same dialog its page uses");
  assert.match(settings, /<header><h1>Agent<\/h1>/);
  assert.doesNotMatch(app, /\{teammateConversations\.map\(\(bot\) => renderSidebarBot\(bot\)\)\}/, "the sidebar has no teammate roster");
  assert.match(app, /sessions=\{workSessions\}\s+onOpenSession=\{openWorkSession\}\s+agentName=\{primaryAgent\?\.name \|\| "Outpost"\}/);

  assert.match(views, /workspace-work-row__session is-\$\{session\.status\}/);
  assert.match(views, /Have \$\{agentName\} work on \$\{item\.title\}/);
  assert.match(views, /import \{ workSessionLabel \} from "\.\/workSessions";/);
  assert.match(styles, /\.workspace-work-row__session\.is-needs-input/);
  assert.match(styles, /\.sidebar-rail__status\.is-needs-input/);
  for (const selector of ["sidebar-rail__status\\.is-needs-input", "bot-row__status\\.is-needs-input", "codebase-thread__awaiting"]) {
    assert.match(styles, new RegExp(`\\.${selector} \\{[^}]*border: 1\\.5px solid var\\(--danger\\);[^}]*radial-gradient\\(circle, var\\(--danger\\)`), `${selector} renders as a ring with a center dot`);
  }
  assert.match(styles, /\.chat-history__surface \{[^}]*width: min\(375px,/);

  assert.match(settings, /\{ id: "agents", label: "Agent", icon: UsersThree \},\s*\{ id: "memory", label: "Memory", icon: Brain \}/);
  assert.doesNotMatch(settings, /Additional teammates|advancedTeammates/);
  assert.doesNotMatch(settings, /teammates can run|teammate events|teammate finishes|Search projects, teammates/);
  assert.doesNotMatch(app, /label: "Teammates"|id: "teammates"|mentionBots|Tag a teammate/);
  assert.doesNotMatch(app, /onOpenTeammate|bots=\{teammateConversations\}/);
  assert.doesNotMatch(palette, /Create new agent|CREATE_ID|canCreate|label: "Teammates"|onOpenTeammate|Search projects, teammates/);
  assert.match(palette, /Search pages, projects, databases, and schedules/);
  assert.match(palette, /onOpenAgent/);
});
