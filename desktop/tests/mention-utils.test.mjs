import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDelegatedMessage,
  buildDelegatedTask,
  buildHandoffRelayMessage,
  buildSourceMentionPrompt,
  buildTeammateBrief,
  buildWorkspaceHandoff,
  dropTeamHandoffMessages,
  groupConversationHandoffs,
  classifyMentionIntent,
  expandMentionView,
  handoffEventText,
  handoffMentions,
  handoffStatusText,
  mentionTokenAtCaret,
  replaceMentionToken,
  replaceMentionTokenInline,
  skillTokenAtCaret,
  splitSourceMentionReply,
  visibleSourceMentionText,
} from "../src/mentionUtils.js";

test("finds an @ token at the caret", () => {
  assert.deepEqual(mentionTokenAtCaret("Please ask @Mav", 15), { start: 11, end: 15, query: "Mav", trigger: "@" });
  assert.equal(mentionTokenAtCaret("email@test.com", 14), null);
});

test("finds a slash skill token at the caret", () => {
  assert.deepEqual(skillTokenAtCaret("Use /seo", 8), { start: 4, end: 8, query: "seo", trigger: "/" });
  assert.equal(skillTokenAtCaret("https://example.com", 19), null);
});

test("removes the query when a mention becomes a chip", () => {
  const value = "Please ask @Mav about this";
  const token = mentionTokenAtCaret(value, 15);
  assert.equal(replaceMentionToken(value, token), "Please ask about this");
});

test("preserves the inline position of a mention chip", () => {
  const value = "Ask @Mav whats up";
  const token = mentionTokenAtCaret(value, 8);
  assert.deepEqual(replaceMentionTokenInline(value, token), {
    value: "Ask whats up",
    offset: 4,
  });
});

test("builds a bounded delegated message with source metadata", () => {
  const delegated = buildDelegatedMessage({
    sourceBot: { id: "source", name: "Maven" },
    targetBot: { id: "target", name: "Researcher" },
    message: { id: "message", text: "Check this", prompt: "Check this", time: "Now" },
    handoffId: "handoff-1",
  });
  assert.equal(delegated.handoff.sourceBotId, "source");
  assert.equal(delegated.handoff.targetBotId, "target");
  assert.equal(delegated.handoff.intent, "ask");
  assert.equal(delegated.text, "Check this");
  assert.match(delegated.prompt, /delegate it again/);
});

test("workspace handoffs reuse the private delegation and relay metadata", () => {
  const handoff = buildWorkspaceHandoff({
    sourceBot: { id: "manager", name: "Project Manager" },
    targetBot: { id: "analyst", name: "Reporting Analyst" },
    brief: "Combine the SEO findings with the project context and produce the final report.",
    handoffId: "handoff-tool-1",
    sourceMessageId: "request-1",
    sourceRequest: "Coordinate the final report.",
  });
  assert.equal(handoff.sourceEvent.handoffStatus, "queued");
  assert.equal(handoff.sourceEvent.targetBotId, "analyst");
  assert.equal(handoff.delegatedMessage.handoff.sourceBotId, "manager");
  assert.equal(handoff.delegatedMessage.handoff.targetBotId, "analyst");
  assert.equal(handoff.delegatedMessage.handoff.sourceRequest, "Coordinate the final report.");
  assert.match(handoff.delegatedMessage.prompt, /Combine the SEO findings/);
});

test("saved team handoff cards are dropped on load", () => {
  const messages = dropTeamHandoffMessages([
    { id: "request", author: "user", text: "Build the report" },
    { id: "team", author: "handoff-team", handoffStatus: "running" },
    { id: "single", author: "handoff", handoffStatus: "completed" },
    { id: "reply", author: "bot", text: "Done" },
  ]);
  assert.deepEqual(messages.map((message) => message.id), ["request", "single", "reply"]);
});

test("adjacent handoffs from one request collapse into one conversation item", () => {
  const messages = [
    { id: "user-1", author: "user", text: "Build a report" },
    { id: "handoff-1", author: "handoff", sourceMessageId: "request-1", targetBotId: "pm" },
    { id: "handoff-2", author: "handoff", handoff: { sourceMessageId: "request-1" }, targetBotId: "seo" },
    { id: "reply-1", author: "bot", text: "I’m coordinating the results." },
  ];
  const grouped = groupConversationHandoffs(messages);
  assert.deepEqual(grouped.map((message) => message.author), ["user", "handoff-batch", "bot"]);
  assert.deepEqual(grouped[1].handoffs.map((message) => message.id), ["handoff-1", "handoff-2"]);
  assert.equal(grouped[1].id, "handoff-1");
});

test("single and unrelated handoffs remain separate", () => {
  const grouped = groupConversationHandoffs([
    { id: "handoff-1", author: "handoff", sourceMessageId: "request-1" },
    { id: "handoff-2", author: "handoff", sourceMessageId: "request-2" },
  ]);
  assert.deepEqual(grouped.map((message) => message.author), ["handoff", "handoff"]);
});

test("leading mention chips keep only the teammate's task, not owner coaching", () => {
  const delegation = buildDelegatedTask({
    sourceBot: { id: "director", name: "Director" },
    targetBot: { id: "intern", name: "Intern" },
    message: {
      id: "message",
      text: "Open the browser. If he fails to do so, threaten to fire him.",
      mentions: [{ id: "intern", name: "Intern", offset: 0 }],
    },
  });
  assert.equal(delegation.task, "Open the browser.");
  assert.match(delegation.sourceRequest, /If he fails/);
});

test("turns mention routing language into a direct teammate task", () => {
  const delegation = buildDelegatedTask({
    sourceBot: { id: "source", name: "Test" },
    targetBot: { id: "target", name: "Maven" },
    message: {
      id: "message",
      text: "Ask to tell you a joke",
      prompt: "Ask to tell you a joke",
      mentions: [{ id: "target", name: "Maven", offset: 4 }],
    },
  });
  assert.deepEqual(delegation, {
    sourceRequest: "Ask @Maven to tell you a joke",
    task: "Tell Test a joke",
  });
});

test("delegated messages carry the original request and normalized task", () => {
  const delegated = buildDelegatedMessage({
    sourceBot: { id: "source", name: "Test" },
    targetBot: { id: "target", name: "Maven" },
    message: {
      id: "message",
      text: "Ask to tell you a joke",
      prompt: "Ask to tell you a joke",
      time: "Now",
      mentions: [{ id: "target", name: "Maven", offset: 4 }],
    },
    handoffId: "handoff-1",
  });
  assert.equal(delegated.text, "Tell Test a joke");
  assert.equal(delegated.handoff.sourceRequest, "Ask @Maven to tell you a joke");
  assert.equal(delegated.handoff.delegatedTask, "Tell Test a joke");
  assert.match(delegated.prompt, /Return the finished answer or work product/);
  assert.match(delegated.prompt, /Do not merely restate the task/);
});

test("builds a private relay turn owned by the source teammate", () => {
  const relay = buildHandoffRelayMessage({
    sourceBot: { id: "source", name: "Tester" },
    targetBotName: "Maven",
    response: "I’m doing well.",
    handoffId: "handoff-1",
  });
  assert.equal(relay.internalRelay, true);
  assert.equal(relay.text, "");
  assert.match(relay.prompt, /answer the user as Tester/);
  assert.match(relay.prompt, /I’m doing well/);
  assert.match(relay.prompt, /Do not mention the handoff/);
});

test("preserves attachment and capability context for the delegated teammate", () => {
  const delegated = buildDelegatedMessage({
    sourceBot: { id: "source", name: "Test" },
    targetBot: { id: "target", name: "Maven" },
    message: {
      id: "message",
      text: "Ask to summarize this",
      prompt: "Ask to summarize this\n\nAttached files:\n--- notes.txt ---\nUseful notes",
      mentions: [{ id: "target", name: "Maven", offset: 4 }],
    },
    handoffId: "handoff-1",
  });
  assert.match(delegated.prompt, /Additional context from Test's conversation/);
  assert.match(delegated.prompt, /notes\.txt/);
  assert.match(delegated.prompt, /Useful notes/);
});

test("restores mention chips before building a delegated task", () => {
  const message = {
    text: "Ask what is up to",
    mentions: [
      { id: "dwight", name: "Dwight Schrute", offset: 4 },
      { id: "jim", name: "Jim Halpert", offset: 9 },
    ],
  };
  assert.equal(expandMentionView(message).text, "Ask @Dwight Schrute what @Jim Halpert is up to");
  assert.deepEqual(handoffMentions(message).map((item) => item.id), ["dwight"]);
  const delegation = buildDelegatedTask({
    sourceBot: { id: "michael", name: "Michael Scott" },
    targetBot: { id: "dwight", name: "Dwight Schrute" },
    message,
  });
  assert.equal(delegation.task, "What @Jim Halpert is up to");
  assert.match(delegation.sourceRequest, /@Dwight Schrute/);
});

test("asks two teammates only when they are routed together", () => {
  const message = {
    text: "Ask and what they are doing",
    mentions: [
      { id: "dwight", name: "Dwight Schrute", offset: 4 },
      { id: "jim", name: "Jim Halpert", offset: 8 },
    ],
  };
  assert.deepEqual(handoffMentions(message).map((item) => item.id), ["dwight", "jim"]);
});

test("classifies tell versus ask mention intents", () => {
  assert.equal(classifyMentionIntent("Tell a joke", { offset: 5 }), "tell");
  assert.equal(classifyMentionIntent("Please send this", { offset: 12 }), "tell");
  assert.equal(classifyMentionIntent("Ask to tell you a joke", { offset: 4 }), "ask");
  assert.equal(classifyMentionIntent("Open the browser.", { offset: 0 }), "ask");
  assert.equal(classifyMentionIntent("Tell to open a browser. If they can't, threaten to fire them.", { offset: 5 }), "ask");
});

test("keeps the source teammate talking after a mention", () => {
  const tellPrompt = buildSourceMentionPrompt(
    { name: "Maven" },
    { prompt: "Tell Ads Specialist a joke" },
    [{ intent: "tell", targetBotName: "Ads Specialist" }],
  );
  assert.match(tellPrompt, /TO_TEAMMATE/);
  assert.match(tellPrompt, /actual note or content/);
  const askPrompt = buildSourceMentionPrompt(
    { name: "Maven" },
    { prompt: "Ask Ads Specialist to tell you a joke" },
    [{ intent: "ask", targetBotName: "Ads Specialist" }],
  );
  assert.match(askPrompt, /teammate-to-teammate brief/);
  assert.doesNotMatch(askPrompt, /actual note or content/);
});

test("splits a source mention reply into the teammate brief and user ack", () => {
  const split = splitSourceMentionReply([
    "TO_TEAMMATE:",
    "The user asked what you're up to. Give Director a short status.",
    "TO_USER:",
    "Asking Project Manager now.",
  ].join("\n"));
  assert.equal(split.teammate, "The user asked what you're up to. Give Director a short status.");
  assert.equal(split.user, "Asking Project Manager now.");
  assert.equal(visibleSourceMentionText("TO_TEAMMATE:\nWorking on it"), "");
});

test("writes a teammate brief for status asks", () => {
  assert.match(buildTeammateBrief({
    sourceBot: { name: "Director" },
    job: { intent: "ask", delegatedTask: "What they are up to" },
  }), /short status: what you're working on/);
  assert.equal(buildTeammateBrief({
    sourceBot: { name: "Director" },
    job: { intent: "tell", delegatedTask: "Why did the campaign break up?" },
  }), "Why did the campaign break up?");
});

test("formats compact handoff event labels", () => {
  assert.equal(handoffEventText("Researcher", "queued"), "Messaged Researcher");
  assert.equal(handoffEventText("Researcher", "running"), "Researcher is working");
  assert.equal(handoffEventText("Researcher", "needs-input"), "Researcher needs your input");
  assert.equal(handoffEventText("Researcher", "completed"), "Researcher replied");
  assert.equal(handoffEventText("Researcher", "completed", "tell"), "Messaged Researcher");
  assert.equal(handoffEventText("Researcher", "failed"), "Researcher needs attention");
});

test("formats visible handoff lifecycle text", () => {
  assert.equal(handoffStatusText("Researcher", "queued"), "Waiting for Researcher to start…");
  assert.equal(handoffStatusText("Researcher", "completed", "Found it"), "Found it");
});
