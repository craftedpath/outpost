import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { editableUserMessageId, lastEditableUserMessageId, messageVersions, replacedFileCheckpoints, rewindForEdit, switchMessageVersion, userMessagePrompt } from '../src/userMessageEdit.js';
import { userMessageFields } from '../src/composerAttachments.js';
import { branchConversation } from '../src/conversationBranch.js';
import { createWorkMessage, updateWorkTranscript } from '../src/workTranscript.js';
import { openRunSession, outpostSessionDir, promptWithHistory } from '../electron/ai/pi-session.mjs';

const checkpoint = { threadId: 'session.jsonl', entryId: 'entry-a1' };
const conversation = (overrides = {}) => ({
  id: 'bot',
  status: 'idle',
  threadId: 'session.jsonl',
  messages: [
    { id: 'u1', author: 'user', text: 'First question' },
    { id: 'a1', author: 'bot', runId: 'r1', work: { status: 'completed', sessionCheckpoint: checkpoint, items: [{ type: 'message', text: 'First answer' }] } },
    { id: 'u2', author: 'user', runId: 'r2', text: 'Later question', attachments: [{ name: 'notes.txt', kind: 'text', content: 'Some notes' }], capabilities: [{ type: 'skill', name: 'seo-audit', offset: 0 }] },
    { id: 'a2', author: 'bot', runId: 'r2', work: { status: 'completed', items: [{ type: 'message', text: 'Later answer' }] } },
  ],
  ...overrides,
});

test('only the latest user message in an idle one-on-one chat is editable', () => {
  assert.equal(editableUserMessageId(conversation()), 'u2');
  for (const status of ['working', 'needs-input']) assert.equal(editableUserMessageId(conversation({ status })), null);
  assert.equal(editableUserMessageId(conversation({ kind: 'group', participantIds: ['a', 'b'] })), null);
  assert.equal(editableUserMessageId(conversation({ messages: [{ id: 'a', author: 'bot', text: 'Hi' }] })), null);
  const pending = conversation();
  pending.messages.push({ id: 'c', author: 'choice', choiceStatus: 'pending', text: 'Pick one', choices: ['A', 'B'] });
  assert.equal(editableUserMessageId(pending), null);
});

test('an edit cuts the chat before the message and forks from the previous reply', () => {
  const source = conversation();
  const before = structuredClone(source);
  const edit = rewindForEdit(source, 'u2', '  Rewritten question  ', { id: 'edited-1' });
  assert.deepEqual(source, before);
  assert.deepEqual(edit.conversation.messages.map((message) => message.id), ['u1', 'a1']);
  assert.equal(edit.conversation.threadId, null);
  assert.equal(edit.message.id, 'edited-1');
  assert.equal(edit.message.text, 'Rewritten question');
  assert.deepEqual(edit.message.attachments, source.messages[2].attachments);
  assert.match(edit.message.prompt, /^Rewritten question\n\n/);
  assert.match(edit.message.prompt, /--- notes.txt ---\nSome notes/);
  assert.match(edit.message.prompt, /Use the explicitly selected "seo-audit" skill/);
  assert.deepEqual(edit.message.rewind, { checkpoint });
});

test('an edit without a completed prior run starts a new session', () => {
  const first = conversation({ messages: [{ id: 'u1', author: 'user', text: 'Only question' }, { id: 'a1', author: 'bot', text: 'Answer' }] });
  const edit = rewindForEdit(first, 'u1', 'Different question', { id: 'edited-2' });
  assert.deepEqual(edit.conversation.messages, []);
  assert.deepEqual(edit.message.rewind, { checkpoint: null });
  const stopped = conversation();
  stopped.messages[1] = { ...stopped.messages[1], work: { status: 'stopped', items: [] } };
  assert.deepEqual(rewindForEdit(stopped, 'u2', 'Again', { id: 'edited-3' }).message.rewind, { checkpoint: null });
});

test('an edit is refused for older, empty, or running messages', () => {
  assert.equal(rewindForEdit(conversation(), 'u1', 'Older', { id: 'x' }), null);
  assert.equal(rewindForEdit(conversation(), 'u2', '   ', { id: 'x' }), null);
  assert.equal(rewindForEdit(conversation({ status: 'working' }), 'u2', 'Busy', { id: 'x' }), null);
});

test('the shared prompt keeps the composer format', () => {
  assert.equal(userMessagePrompt({ text: 'Plain' }), 'Plain');
  assert.equal(userMessagePrompt({ text: 'Plan it', planMode: true }), 'Plan it\n\nPlan mode is enabled. Briefly plan the work before taking action, then execute the plan.');
});

test('an edit without a checkpoint seeds the whole visible transcript', () => {
  const messages = [...Array.from({ length: 20 }, (_, index) => ({ author: 'user', text: `Question ${index}` })), { author: 'bot', text: 'Answer' }];
  const prompt = promptWithHistory({ rewind: { checkpoint: null }, messages, prompt: 'Edited' }, false);
  assert.match(prompt, /Question 0\n/);
  assert.match(prompt, /Current request:\nEdited$/);
  assert.equal(promptWithHistory({ rewind: { checkpoint }, messages, prompt: 'Edited' }, true), 'Edited');
});

test('an edit forks the Pi session at its own checkpoint and leaves the source untouched', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orbit-edit-session-'));
  try {
    const manager = SessionManager.create(directory, outpostSessionDir(directory));
    manager.appendMessage({ role: 'user', content: 'Branch point', timestamp: 1 });
    const branchEntry = manager.appendMessage({ role: 'assistant', content: [{ type: 'text', text: 'Branch answer' }], timestamp: 2 });
    manager.appendMessage({ role: 'user', content: 'First question', timestamp: 3 });
    const entryId = manager.appendMessage({ role: 'assistant', content: [{ type: 'text', text: 'First answer' }], timestamp: 4 });
    manager.appendMessage({ role: 'user', content: 'Original wording', timestamp: 5 });
    manager.appendMessage({ role: 'assistant', content: [{ type: 'text', text: 'Original reply' }], timestamp: 6 });
    const threadId = manager.getSessionFile();
    const before = await readFile(threadId, 'utf8');
    const request = { threadId: null, rewind: { checkpoint: { threadId, entryId } }, branchOrigin: { checkpoint: { threadId, entryId: branchEntry } } };
    const { sessionManager, resuming } = await openRunSession(directory, request, directory);
    assert.equal(resuming, true);
    const forkText = await readFile(sessionManager.getSessionFile(), 'utf8');
    assert.match(forkText, /First answer/);
    assert.doesNotMatch(forkText, /Original wording|Original reply/);
    assert.equal(await readFile(threadId, 'utf8'), before);

    const missing = await openRunSession(directory, { rewind: { checkpoint: { threadId, entryId: 'gone' } } }, directory);
    assert.equal(missing.resuming, false);
    await assert.rejects(openRunSession(directory, { branchOrigin: { checkpoint: { threadId, entryId: 'gone' } } }, directory), /no longer available/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

/** Sends an edit the way App does: trim, then append the new message and its reply. */
function applyEdit(chat, messageId, text, id, reply) {
  const edit = rewindForEdit(chat, messageId, text, { id });
  return {
    ...edit.conversation,
    threadId: `${id}-session`,
    messages: [...edit.conversation.messages, { id: `user-${id}`, author: 'user', ...userMessageFields(edit.message) }, { id: `reply-${id}`, author: 'bot', text: reply }],
  };
}

test('a working chat offers stop-and-edit on its latest message only', () => {
  const working = conversation({ status: 'working', runId: 'r2' });
  assert.equal(editableUserMessageId(working), null);
  assert.equal(lastEditableUserMessageId(working), 'u2');
  const steering = conversation();
  steering.messages.push({ id: 'steer', author: 'user', text: 'Also this', steerPending: true });
  assert.equal(lastEditableUserMessageId(steering), null);
});

test('edits keep every version, and switching restores its replies and session', () => {
  let chat = conversation();
  chat = applyEdit(chat, 'u2', 'Second wording', 'e1', 'Second reply');
  const edited = chat.messages.at(-2);
  assert.deepEqual(messageVersions(edited), { count: 2, index: 1 });
  assert.equal(chat.threadId, 'e1-session');

  chat = switchMessageVersion(chat, edited.id, 0);
  assert.deepEqual(chat.messages.map((message) => message.id), ['u1', 'a1', 'u2', 'a2']);
  assert.equal(chat.threadId, 'session.jsonl');
  assert.deepEqual(messageVersions(chat.messages[2]), { count: 2, index: 0 });

  chat = switchMessageVersion(chat, 'u2', 1);
  assert.deepEqual(chat.messages.slice(2).map((message) => message.text), ['Second wording', 'Second reply']);
  assert.equal(chat.threadId, 'e1-session');

  chat = applyEdit(chat, chat.messages[2].id, 'Third wording', 'e2', 'Third reply');
  assert.deepEqual(messageVersions(chat.messages[2]), { count: 3, index: 2 });
  chat = switchMessageVersion(chat, chat.messages[2].id, 1);
  assert.deepEqual(chat.messages.slice(2).map((message) => message.text), ['Second wording', 'Second reply']);
  assert.equal(JSON.parse(JSON.stringify(chat)).messages[2].editVersions.list.filter(Boolean).length, 2);
});

test('versions stay put while a run is working and in branches', () => {
  const chat = applyEdit(conversation(), 'u2', 'Second wording', 'e1', 'Second reply');
  const working = { ...chat, status: 'working' };
  assert.equal(switchMessageVersion(working, chat.messages[2].id, 0), working);
  const branch = branchConversation(chat, 'reply-e1', { id: 'fork' });
  assert.equal(branch.messages.some((message) => message.editVersions), false);
});

test('runs record file checkpoints and an edit finds the ones it replaces', () => {
  const fileCheckpoint = { root: '/repo', before: 'aaa', after: 'bbb' };
  const finished = updateWorkTranscript({ messages: [createWorkMessage('r9')] }, { type: 'run.failed', runId: 'r9', error: 'Run stopped', fileCheckpoint });
  assert.deepEqual(finished.messages[0].work.fileCheckpoint, fileCheckpoint);
  assert.equal(finished.messages[0].work.status, 'stopped');
  const chat = conversation();
  chat.messages[3] = { ...chat.messages[3], work: { ...chat.messages[3].work, fileCheckpoint } };
  assert.deepEqual(replacedFileCheckpoints(chat, 'u2'), [fileCheckpoint]);
  assert.deepEqual(replacedFileCheckpoints(chat, 'missing'), []);
});
