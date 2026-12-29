import test from "node:test";
import assert from "node:assert/strict";
import {
  appendChoicePrompt,
  buildChoicePromptRelay,
  choiceLetter,
  choicePromptQuestion,
  CUSTOM_CHOICE_LABEL,
  createChoicePromptMessage,
  dismissChoicePromptsForRun,
  dismissedChoiceText,
  findPendingChoice,
  hasPendingChoice,
  isCustomChoiceLabel,
  resolveChoicePromptMessage,
  withChoicePromptOutcome,
} from "../src/choicePrompt.js";

const maven = {
  id: "maven",
  name: "Maven",
  messages: [],
  messageQueue: [],
  queuePaused: true,
};

test("choice letters stay sequential", () => {
  assert.deepEqual([0, 1, 2, 3].map(choiceLetter), ["A", "B", "C", "D"]);
});

test("write-in labels are detected so the custom field can stay hidden", () => {
  assert.equal(isCustomChoiceLabel(CUSTOM_CHOICE_LABEL), true);
  assert.equal(isCustomChoiceLabel("Something else"), true);
  assert.equal(isCustomChoiceLabel("Yes, JCJ is in SEO scope"), false);
});

test("a choice prompt is appended once and ignored while one is pending", () => {
  const first = appendChoicePrompt(maven, {
    question: "Is JCJ an SEO book now?",
    choices: ["Yes, JCJ is in SEO scope", "One-off test only", "Ask PM to add it in Relay"],
    runId: "run-1",
    botId: "maven",
  }, { id: "choice-1" });
  assert.equal(hasPendingChoice(first), true);
  assert.equal(first.messages[0].author, "choice");
  assert.equal(first.messages[0].allowCustom, true);
  assert.deepEqual(first.messages[0].choices, [
    "Yes, JCJ is in SEO scope",
    "One-off test only",
    "Ask PM to add it in Relay",
  ]);

  const second = appendChoicePrompt(first, {
    question: "Another question?",
    choices: ["Yes", "No"],
    runId: "run-1",
    botId: "maven",
  }, { id: "choice-2" });
  assert.equal(second.messages.length, 1);
  assert.equal(findPendingChoice(second.messages, "run-1").id, "choice-1");
});

test("answering a choice builds a hidden relay and dismissing does not", () => {
  const pending = createChoicePromptMessage({
    id: "choice-1",
    question: "Is JCJ an SEO book now?",
    choices: ["Yes, JCJ is in SEO scope", "One-off test only"],
    runId: "run-1",
    botId: "maven",
  });
  const answered = resolveChoicePromptMessage(pending, {
    status: "answered",
    answer: "One-off test only",
    choiceKey: "B",
  });
  assert.equal(answered.choiceStatus, "answered");
  assert.equal(answered.text, "Chose: One-off test only");
  assert.equal(typeof answered.answeredAt, "number", "answers record when they were given, so only fresh ones animate");

  const withRelay = withChoicePromptOutcome({ ...maven, messages: [answered] }, buildChoicePromptRelay({
    promptId: "choice-1",
    question: "Is JCJ an SEO book now?",
    answer: "One-off test only",
    choiceKey: "B",
  }));
  assert.equal(withRelay.queuePaused, false);
  assert.equal(withRelay.messageQueue[0].id, "choice-outcome-choice-1");
  assert.equal(withRelay.messageQueue[0].internalRelay, true);
  assert.match(withRelay.messageQueue[0].prompt, /They chose B: One-off test only/);

  const dismissed = resolveChoicePromptMessage(pending, { status: "dismissed" });
  assert.equal(dismissed.choiceStatus, "dismissed");
  assert.equal(dismissed.question, "Is JCJ an SEO book now?");
  assert.equal(dismissed.text, "Prompt dismissed by user");
  assert.equal(dismissedChoiceText(), dismissed.text);
  assert.equal(choicePromptQuestion(dismissed), "Is JCJ an SEO book now?");

  const legacy = resolveChoicePromptMessage({
    author: "choice",
    choiceStatus: "pending",
    text: "Ship this as a one-off?",
  }, { status: "dismissed" });
  assert.equal(legacy.text, "Prompt dismissed by user");
  assert.equal(legacy.question, "Ship this as a one-off?");
  assert.equal(dismissedChoiceText(), "Prompt dismissed by user");
});

test("a live tool permission is a heading-free Allow/Deny prompt", () => {
  const permission = createChoicePromptMessage({
    id: "choice-tool",
    question: "Allow this tool: Read workspace?",
    choices: ["Allow", "Deny"],
    livePermission: true,
    runId: "run-1",
  });
  assert.equal(permission.livePermission, true);
  assert.equal(permission.allowCustom, false);
  assert.deepEqual(permission.choices, ["Allow", "Deny"]);
});

test("stopping a run dismisses only that run's pending choice", () => {
  const bot = {
    ...maven,
    messages: [
      createChoicePromptMessage({
        id: "choice-1",
        question: "Keep going?",
        choices: ["Yes", "No"],
        runId: "run-1",
      }),
    ],
  };
  const dismissed = dismissChoicePromptsForRun(bot, "run-1");
  assert.equal(dismissed.messages[0].choiceStatus, "dismissed");
  assert.equal(dismissed.messages[0].text, "Prompt dismissed by user");
  assert.equal(dismissChoicePromptsForRun(bot, "run-2"), bot);
});
