import test from "node:test";
import assert from "node:assert/strict";
import { createDemoRoutineTriggers, triggerErrorMessage, triggerRoutineIndex, triggerRunResult } from "../src/routineTriggers.js";

test("a finished trigger run reports a short summary and its pull request link", () => {
  const result = triggerRunResult("Fixed the null check.\n\nDocs: https://laravel.com/docs and PR https://github.com/acme/app/pull/42.");
  assert.equal(result.url, "https://github.com/acme/app/pull/42");
  assert.match(result.summary, /^Fixed the null check/);

  assert.equal(triggerRunResult("See https://example.com/report.").url, "https://example.com/report");
  assert.deepEqual(triggerRunResult(""), {});
  assert.equal(triggerRunResult("a".repeat(5000)).summary.length, 1800);
});

test("each trigger maps to the first routine that holds it", () => {
  const index = triggerRoutineIndex([
    { botId: "agent", routine: { id: "r1", trigger: { id: "t1" } } },
    { botId: "code", routine: { id: "r2", trigger: { id: "t1" } } },
    { botId: "code", routine: { id: "r3", trigger: { id: "t2" } } },
    { botId: "code", routine: { id: "r4" } },
  ]);
  assert.deepEqual([...index.keys()], ["t1", "t2"]);
  assert.equal(index.get("t1").routine.id, "r1");
});

test("network failures read as an account problem, other errors pass through", () => {
  assert.match(triggerErrorMessage(new Error("fetch failed")), /could not reach your account/);
  assert.match(triggerErrorMessage(new TypeError("Failed to fetch")), /could not reach your account/);
  assert.equal(triggerErrorMessage(new Error("Choose a form in this workspace.")), "Choose a form in this workspace.");
});

test("the sandbox demo creates, reads, and deletes a webhook trigger", async () => {
  const demo = createDemoRoutineTriggers({ now: () => Date.parse("2026-10-14T12:00:00Z") });
  const { trigger } = await demo({ action: "create", attributes: { source: "webhook" } });
  assert.match(trigger.url, /\/api\/orbit\/hooks\//);
  assert.equal((await demo({ action: "get", id: trigger.id })).recent_events[0].status, "completed");
  assert.equal((await demo({ action: "update", id: trigger.id, attributes: { verification: "nightwatch" } })).trigger.needs_secret, true);
  await demo({ action: "delete", id: trigger.id });
  await assert.rejects(demo({ action: "get", id: trigger.id }), /no longer exists/);
});

test("the sandbox demo lists Slack workspaces and keeps a Slack trigger's channels", async () => {
  const { slackTriggerSnapshot } = await import("../src/routineTriggers.js");
  const demo = createDemoRoutineTriggers();
  assert.equal((await demo({ action: "list" })).slack_workspaces[0].workspace, "Acme");
  const { trigger } = await demo({ action: "create", attributes: { source: "slack", slack_workspace: "slack-globex", slack_event: "mention" } });
  assert.equal(trigger.slack.workspace, "Globex");
  const updated = (await demo({ action: "update", id: trigger.id, attributes: { slack_event: "channel_message", slack_channels: ["#billing"] } })).trigger;
  assert.deepEqual(slackTriggerSnapshot(updated), { id: trigger.id, source: "slack", slackWorkspace: "Globex", slackEvent: "channel_message", slackChannels: ["billing"] });
  assert.equal((await demo({ action: "get", id: trigger.id })).recent_events[0].event, "slack.mention");
  const { channels } = await demo({ action: "slack_channels", slackWorkspace: "slack-globex" });
  assert.deepEqual(channels.map((channel) => channel.name), ["billing", "eng-alerts", "general", "random", "sales", "support"]);
  const picked = (await demo({ action: "update", id: trigger.id, attributes: { slack_channels: [channels[5].id, channels[0].id] } })).trigger;
  assert.deepEqual(picked.slack.channels.map((channel) => channel.name), ["support", "billing"], "the picker saves channel IDs");
  await assert.rejects(demo({ action: "slack_channels", slackWorkspace: "slack-missing" }), /Connect that Slack workspace/);
});
