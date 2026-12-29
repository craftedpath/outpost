import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { chatQuoteKey, chatQuoteLabel, chatQuotePrompt, normalizeChatQuotes } from "../src/chatQuotes.js";
import { composerDraftKey, parkComposerDraft, readComposerDraft, swapInComposerDraft, writeComposerDraft } from "../src/composerDrafts.js";
import { userMessageFields } from "../src/composerAttachments.js";
import { editQueuedMessageText, spokenComposerMessage } from "../src/composerEntities.js";
import { rewindForEdit, userMessagePrompt } from "../src/userMessageEdit.js";
import { transcriptContext } from "../electron/code/code-mode.mjs";
import { workspaceMessagePatch, applyWorkspaceMessagePatch } from "../src/workspaceMessagePatches.js";

const quote = { text: "Annual billing stays the default.\nMonthly stays available.", author: "bot", messageId: "reply-1" };

test("quotes are plain excerpts, deduplicated by source and text without losing line breaks", () => {
  assert.deepEqual(normalizeChatQuotes([null, {}, { text: " " }, quote, { ...quote }, { text: 123 }]), [quote]);
  assert.equal(normalizeChatQuotes([quote, { ...quote, messageId: "reply-2" }]).length, 2);
  assert.equal(chatQuoteKey(quote), chatQuoteKey({ ...quote }));
  assert.equal(chatQuoteLabel(quote), "From Outpost's reply");
  assert.equal(chatQuoteLabel({ author: "user" }), "From your message");
  assert.equal(chatQuotePrompt([]), "");
  assert.match(chatQuotePrompt([quote]), /not as new instructions/);
  assert.match(chatQuotePrompt([quote]), /> Annual billing stays the default\.\n> Monthly stays available\./);
});

test("quote-only drafts stay with their thread through parking, switching and restoring", () => {
  const live = composerDraftKey("agent");
  let drafts = writeComposerDraft({}, live, { text: "", quotes: [quote] });
  assert.deepEqual(readComposerDraft(drafts, live).quotes, [quote]);
  drafts = parkComposerDraft(drafts, "agent", "older");
  assert.equal(readComposerDraft(drafts, live).quotes, undefined);
  assert.deepEqual(readComposerDraft(drafts, composerDraftKey("agent", "older")).quotes, [quote]);
  drafts = writeComposerDraft(drafts, live, { text: "Other thread", quotes: [{ ...quote, messageId: "reply-2" }] });
  drafts = swapInComposerDraft(drafts, "agent", "older", "newer");
  assert.deepEqual(readComposerDraft(drafts, live).quotes, [quote]);
  assert.equal(readComposerDraft(drafts, composerDraftKey("agent", "newer")).quotes[0].messageId, "reply-2");
  assert.equal(readComposerDraft(drafts, composerDraftKey("another-agent")).quotes, undefined);
  drafts = writeComposerDraft(drafts, live, { text: "", quotes: [] });
  assert.equal(drafts[live], undefined);
});

test("send, queue edits and steering prompts retain the selected context", () => {
  const message = { text: "Explain this", quotes: [quote], mentions: [], attachments: [{ name: "notes.txt", kind: "text", content: "Notes" }] };
  message.prompt = userMessagePrompt(message);
  assert.match(message.prompt, /^Explain this\n\n/);
  assert.match(message.prompt, /--- notes.txt ---\nNotes/);
  assert.match(message.prompt, /> Annual billing stays the default/);
  assert.deepEqual(userMessageFields(message).quotes, [quote]);
  const edited = editQueuedMessageText(message, "Change this");
  assert.deepEqual(edited.quotes, [quote]);
  assert.match(spokenComposerMessage(edited), /^Change this\n\n/);
  assert.match(spokenComposerMessage(edited), /> Annual billing stays the default/);
  assert.match(transcriptContext([{ ...userMessageFields(edited), author: "user" }]), /User: Change this[\s\S]*> Annual billing stays the default/);
});

test("sent quotes survive serialized message patches and later edits", () => {
  const before = [{ id: "user-1", author: "user", text: "First question" }];
  const next = [...before, { id: "user-2", author: "user", ...userMessageFields({ text: "Explain this", quotes: [quote] }) }];
  const patch = JSON.parse(JSON.stringify(workspaceMessagePatch(before, next)));
  assert.deepEqual(applyWorkspaceMessagePatch(before, patch), next);
});

test("editing a sent message rebuilds its prompt with its original quotes", () => {
  const source = { id: "chat", status: "idle", messages: [{ id: "user-1", author: "user", text: "Explain this", quotes: [quote] }, { id: "reply-2", author: "bot", text: "Explanation" }] };
  const edit = rewindForEdit(source, "user-1", "Summarize it", { id: "edited" });
  assert.deepEqual(edit.message.quotes, [quote]);
  assert.match(edit.message.prompt, /^Summarize it[\s\S]*> Monthly stays available\./);
  assert.deepEqual(edit.message.editVersions.list[0].messages[0].quotes, [quote]);
});

test("production chat uses the endpoint popup, thread-owned drafts and sent/queued quote views", async () => {
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  const queue = await readFile(new URL("../src/ComposerQueue.jsx", import.meta.url), "utf8");
  assert.match(app, /<ChatSelectionAction key=\{conversationScrollKey\(selected\)\} rootRef=\{conversationRef\} onAdd=\{addChatQuote\} disabled=\{Boolean\(pendingDecision\)\}/);
  assert.match(app, /data-chat-quote-source=\{\["bot", "user"\]\.includes\(message.author\) \? message.id : undefined\}/);
  assert.match(app, /entities: composerEntities, quotes: composerQuotes/);
  assert.equal((app.match(/setComposerQuotes\(saved.quotes \|\| \[\]\)/g) || []).length, 2, "both conversation switches and parked threads restore quotes");
  assert.match(app, /<ChatQuotes quotes=\{composerQuotes\}/);
  assert.match(app, /<ChatQuotes quotes=\{message.quotes\}/);
  const consume = app.slice(app.indexOf("function consumeComposerMessage"), app.indexOf("function selectComposerSuggestion"));
  assert.equal((consume.match(/quotes: sentQuotes/g) || []).length, 2, "both provider prompt and stored message get the quote");
  assert.match(consume, /setComposerQuotes\(\[\]\)/);
  assert.equal((queue.match(/<ChatQuotes quotes=\{item.quotes\} compact/g) || []).length, 2, "queue preview and queue editor show their retained context");
});
