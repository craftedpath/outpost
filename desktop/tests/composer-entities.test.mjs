import test from "node:test";
import assert from "node:assert/strict";
import { canEditQueuedMessageText, composerSegments, editQueuedMessageText, expandComposerMentionText, insertComposerEntity, serializeComposerEntities, shiftComposerEntities } from "../src/composerEntities.js";
import { mentionTokenAtCaret } from "../src/mentionUtils.js";

test("insertComposerEntity keeps an existing chip and adds another", () => {
  const current = [{ key: "one", kind: "bot", id: "director", name: "Director", offset: 0 }];
  const nextDraft = "what do you think about @intern?";
  const token = mentionTokenAtCaret(nextDraft, 31);
  const result = insertComposerEntity(nextDraft, current, token, {
    key: "two",
    kind: "bot",
    id: "intern",
    name: "Intern",
  });
  assert.equal(result.draft, "what do you think about ?");
  assert.deepEqual(result.entities.map((entity) => ({ id: entity.id, offset: entity.offset })), [
    { id: "director", offset: 0 },
    { id: "intern", offset: 24 },
  ]);
  assert.equal(composerSegments(result.draft, result.entities).filter((segment) => segment.type === "entity").length, 2);
});

test("shiftComposerEntities moves later chips when earlier text grows", () => {
  const entities = [
    { key: "one", id: "director", offset: 4 },
    { key: "two", id: "intern", offset: 17 },
  ];
  assert.deepEqual(shiftComposerEntities(entities, 17, 5).map((entity) => entity.offset), [4, 22]);
});

test("typing after a leading chip does not move it to the right of the text", () => {
  const entities = [{ key: "one", id: "director", offset: 0 }];
  assert.deepEqual(shiftComposerEntities(entities, 0, 4, { afterEntity: true }).map((entity) => entity.offset), [0]);
  assert.deepEqual(shiftComposerEntities(entities, 0, 4, { afterEntity: false }).map((entity) => entity.offset), [4]);
});

test("expandComposerMentionText puts chip names back into the spoken sentence", () => {
  assert.equal(
    expandComposerMentionText("what do you think about ?", [
      { name: "Director", offset: 0 },
      { name: "Intern", offset: 24 },
    ]),
    "@Director what do you think about @Intern?",
  );
});

test("serializeComposerEntities keeps every mention and capability", () => {
  const { mentions, capabilities } = serializeComposerEntities([
    { kind: "bot", id: "director", name: "Director", offset: 0 },
    { kind: "mcp", id: "linear", name: "Linear", offset: 8 },
  ], "hello", 0);
  assert.equal(mentions.length, 1);
  assert.equal(capabilities.length, 1);
  assert.equal(mentions[0].id, "director");
  assert.equal(capabilities[0].id, "linear");
});

test("editing queued text rewrites the prompt lead and keeps its context blocks", () => {
  const message = {
    id: "q1",
    text: "fix the header",
    prompt: "fix the header\n\nUse the explicitly selected \"Linear\" MCP server for this request.",
    capabilities: [{ type: "mcp", id: "linear", name: "Linear", offset: 14 }],
    attachments: [{ id: "a1", name: "shot.png" }],
  };
  const edited = editQueuedMessageText(message, "  fix it  ");
  assert.equal(edited.text, "fix it");
  assert.equal(edited.prompt, "fix it\n\nUse the explicitly selected \"Linear\" MCP server for this request.");
  assert.equal(edited.capabilities[0].offset, 6);
  assert.deepEqual(edited.attachments, message.attachments);
  assert.equal(edited.id, "q1");
});

test("queued text edits expand mentions and refuse prompts not built from the text", () => {
  const mentioned = { text: "ask for review", prompt: "@Maven ask for review", mentions: [{ id: "m", name: "Maven", offset: 0 }] };
  assert.equal(editQueuedMessageText(mentioned, "ask again").prompt, "@Maven ask again");
  assert.equal(editQueuedMessageText({ text: "plain" }, "changed").text, "changed");
  const routine = { text: "Morning report", prompt: "Run the routine...", routine: { id: "r" } };
  assert.equal(editQueuedMessageText(routine, "Other"), null);
  assert.equal(canEditQueuedMessageText(routine), false);
  assert.equal(canEditQueuedMessageText(mentioned), true);
});

test("plugin chips keep their connection so sent messages can show the product's icon", () => {
  const { capabilities } = serializeComposerEntities([
    { kind: "plugin", id: "orbit:plugin:/app/.orbit/plugins/gmail", name: "Gmail", offset: 0, connection: "google:gmail" },
  ], "check my inbox");
  assert.equal(capabilities[0].type, "plugin");
  assert.equal(capabilities[0].connection, "google:gmail");
});
