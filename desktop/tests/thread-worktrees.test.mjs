import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { folderRunInstructions } from "../electron/code/code-mode.mjs";
import { emptyLiveChat, liveChatFromArchive, moveThreadBetween, normalizeChatArchives, openParkedChat, snapshotLiveChat } from "../src/chatArchive.js";
import { projectParkedThread, updateRunThread } from "../src/runThreads.js";
import { mergedPlaceNote, mergeConflictPrompt, moveThreadAt, ownedWorktreeRoots, releaseThreadWorktree, shouldStartThreadOnBranch, threadBranchTitle, threadFolder, threadFolderById, threadRunPlace, threadWorktree, worktreeStateLabel } from "../src/threadWorktrees.js";

const worktree = { path: "/w/app/fix", root: "/w/app/fix", repo: "/code/app", branch: "orbit/fix", base: "main" };

function folder(overrides = {}) {
  return { id: "cb", kind: "codebase", name: "App", workspace: "/code/app", ...emptyLiveChat(), previousChats: [], ...overrides };
}

test("a thread works in its worktree when it has one and in the folder otherwise", () => {
  assert.equal(threadFolder(folder()), "/code/app");
  assert.equal(threadFolder(folder({ worktree })), "/w/app/fix");
  assert.equal(threadWorktree(folder({ worktree: { ...worktree, base: "" } })), null, "an incomplete record is no worktree");
  assert.equal(threadFolder({ kind: "agent" }), "");
  const parked = { id: "t1", worktree, messages: [] };
  assert.equal(threadFolderById(folder({ previousChats: [parked] }), "t1"), "/w/app/fix");
  assert.equal(threadFolderById(folder({ previousChats: [parked] }), "live"), "/code/app");
  assert.equal(threadFolderById(folder({ worktree }), "codebase"), "/code/app", "a pane shared by the folder stays in the shared folder");
});

test("the worktree follows its thread through parking, projection and run updates", () => {
  const live = folder({ worktree, messages: [{ id: "m1", author: "user", text: "Fix", runId: "run-1" }], runId: "run-1", status: "working" });
  const parked = snapshotLiveChat(live, { id: "t1" });
  assert.deepEqual(parked.worktree, worktree);

  const conversation = folder({ previousChats: [parked] });
  assert.equal(threadFolder(conversation), "/code/app", "the new live thread is back in the shared folder");
  assert.equal(threadFolder(projectParkedThread(conversation, parked)), "/w/app/fix");

  const merged = updateRunThread(conversation, "run-1", (thread) => ({ ...thread, worktree: null }));
  assert.equal(merged.previousChats[0].worktree, null);
  assert.equal(merged.worktree, null);
});

test("a thread on its own branch cannot be moved to another folder", () => {
  const source = folder({ previousChats: [snapshotLiveChat(folder({ worktree, messages: [{ id: "m1", author: "user", text: "Fix" }] }), { id: "t1" })] });
  const target = folder({ id: "other", workspace: "/code/other" });
  assert.equal(moveThreadBetween(source, target, "t1"), null);
});

test("a thread never gets a branch on its own, even while other threads use the folder", () => {
  const idle = folder();
  assert.equal(shouldStartThreadOnBranch(idle, idle, { runId: "run-2" }), false);

  const busy = folder({ status: "working", runId: "run-2", previousChats: [{ id: "t1", status: "working", runId: "run-1", threadId: "session-1", messages: [] }] });
  assert.equal(shouldStartThreadOnBranch(busy, busy, { runId: "run-2" }), false, "another running thread does not branch the new one");

  const recent = folder({ previousChats: [{ id: "t1", status: "idle", threadId: "session-1", lastRunAt: new Date().toISOString(), messages: [] }] });
  assert.equal(shouldStartThreadOnBranch(recent, recent, { runId: "run-2" }), false, "a recently active thread does not branch the new one");
});

test("a folder set to branch every thread does so without another thread running", () => {
  const always = folder({ branchThreads: true });
  assert.equal(shouldStartThreadOnBranch(always, always, { runId: "run-1" }), true);
});

test("the run location stays on Cloud from sending until the cloud branch exists", () => {
  const messages = [{ id: "m1", author: "user", text: "Fix", runId: "run-1" }];
  const cloudWorktree = { ...worktree, cloud: true };
  const starting = folder({ runOn: "cloud", messages, status: "working", runId: "run-1" });
  assert.deepEqual(threadRunPlace(folder({ runOn: "cloud" })), { cloud: true, canChange: true });
  assert.deepEqual(threadRunPlace(starting, { startingInCloud: true }), { cloud: true, canChange: false });
  assert.deepEqual(threadRunPlace({ ...starting, runOn: "mac" }, { startingInCloud: true }), { cloud: true, canChange: false }, "a choice for the next thread does not relabel this one");
  assert.deepEqual(threadRunPlace({ ...starting, worktree: cloudWorktree }), { cloud: true, canChange: false });
  assert.deepEqual(threadRunPlace({ ...starting, worktree: cloudWorktree, status: "idle" }), { cloud: true, canChange: true });
});

test("the run location matches where the next message goes", () => {
  const messages = [{ id: "m1", author: "user", text: "Fix", runId: "run-1" }];
  const failed = folder({ runOn: "cloud", messages, status: "idle" });
  assert.deepEqual(threadRunPlace(failed), { cloud: true, canChange: true }, "a failed cloud start can retry or move to the Mac");
  assert.equal(shouldStartThreadOnBranch(failed, failed, { runId: "run-2" }), true);
  assert.deepEqual(threadRunPlace({ ...failed, status: "working", runId: "run-1" }), { cloud: false, canChange: false }, "a local run stays Local when the folder's choice changes");
  assert.deepEqual(threadRunPlace({ ...failed, threadId: "session-1" }), { cloud: false, canChange: false });
  assert.deepEqual(threadRunPlace({ ...failed, branchOrigin: { messageId: "m0" } }), { cloud: false, canChange: false });
});

test("only a thread without a session can start a branch", () => {
  const always = folder({ branchThreads: true });
  assert.equal(shouldStartThreadOnBranch(always, { ...always, threadId: "session-1" }, { runId: "run-2" }), false);
  assert.equal(shouldStartThreadOnBranch(always, { ...always, status: "working", runId: "run-1" }, { runId: "run-2" }), false, "a second run joins the first one's folder");
  assert.equal(shouldStartThreadOnBranch(always, { ...always, status: "working", runId: "run-2" }, { runId: "run-2" }), true);
  assert.equal(shouldStartThreadOnBranch(always, { ...always, messages: [{ id: "m1", runId: "run-1" }] }, { runId: "run-2" }), true, "a merged thread's next message gets a new branch");
  assert.equal(shouldStartThreadOnBranch(always, { ...always, worktree }, { runId: "run-1" }), false);
  assert.equal(shouldStartThreadOnBranch(always, { ...always, branchOrigin: { messageId: "m0" } }, { runId: "run-1" }), false);
  assert.equal(shouldStartThreadOnBranch(always, always, { runId: "run-1", message: { scheduledRun: { id: "s1" } } }), false);
  assert.equal(shouldStartThreadOnBranch(always, always, { runId: "run-1", message: { handoff: {} } }), false);
  assert.equal(shouldStartThreadOnBranch({ ...always, kind: "agent" }, always, { runId: "run-1" }), false);
  assert.equal(shouldStartThreadOnBranch({ ...always, workspace: "~/scratch" }, always, { runId: "run-1" }), false);
});

test("a merged or discarded branch returns its thread to the shared folder with a fresh session", () => {
  const parked = snapshotLiveChat(folder({ worktree, threadId: "session-1", gitBranch: "orbit/fix", messages: [{ id: "m1", author: "user", text: "Fix" }] }), { id: "t1" });
  const other = { ...worktree, root: "/w/app/other", path: "/w/app/other", branch: "orbit/other" };
  const conversation = folder({ worktree: other, threadId: "session-2", previousChats: [parked] });
  assert.deepEqual(ownedWorktreeRoots(conversation).sort(), ["/w/app/fix", "/w/app/other"]);

  const released = releaseThreadWorktree(conversation, "/w/app/fix", { base: "main" });
  assert.equal(released.previousChats[0].worktree, null);
  assert.equal(released.previousChats[0].threadId, null);
  assert.equal(released.previousChats[0].gitBranch, "main");
  assert.deepEqual(released.worktree, other, "other threads keep their branches");
  assert.equal(released.threadId, "session-2");
  assert.deepEqual(ownedWorktreeRoots(released), ["/w/app/other"]);
});

test("a saved thread keeps its worktree when it is reloaded and reopened", () => {
  const parked = snapshotLiveChat(folder({ worktree, messages: [{ id: "m1", author: "user", text: "Fix" }] }), { id: "t1" });
  assert.deepEqual(normalizeChatArchives([parked])[0].worktree, worktree);
  assert.deepEqual(liveChatFromArchive(parked).worktree, worktree);
  assert.deepEqual(openParkedChat(folder({ previousChats: [parked] }), "t1").worktree, worktree);
});

test("the branch is named from the thread title, or the first message", () => {
  assert.equal(threadBranchTitle({ chatTitle: "Fix unread dot", chatTitleSource: "model" }, { text: "ignored" }), "Fix unread dot");
  assert.equal(threadBranchTitle({}, { text: "  make the\nsidebar faster  " }), "make the sidebar faster");
});

test("the state label says what merging would land", () => {
  assert.equal(worktreeStateLabel({ exists: true, state: "ready", ahead: 2, changes: 1 }, worktree), "2 commits, 1 uncommitted to merge into main");
  assert.equal(worktreeStateLabel({ exists: true, state: "ready", ahead: 1, changes: 0 }, worktree), "1 commit to merge into main");
  assert.equal(worktreeStateLabel({ exists: true, state: "clean", ahead: 0, changes: 0 }, worktree), "Nothing to merge");
  assert.equal(worktreeStateLabel({ exists: true, state: "conflicts" }, worktree), "Conflicts");
  assert.equal(worktreeStateLabel({ exists: false }, worktree), "");
  assert.equal(worktreeStateLabel({ exists: true, state: "ready" }, null), "");
});

test("the conflict prompt names the files and keeps the merge in place", () => {
  const prompt = mergeConflictPrompt({ base: "main", conflicts: ["src/app.js", "README.md"] });
  assert.match(prompt, /Merging main into this thread's branch/);
  assert.match(prompt, /- src\/app\.js\n- README\.md/);
  assert.match(prompt, /Do not abort it/);
});

test("a run on its own branch is told where it is and that Outpost does the merge", () => {
  const lines = folderRunInstructions({ codebase: { id: "cb", name: "App", worktree } }, worktree.path).join("\n");
  assert.match(lines, /folder at \/w\/app\/fix/);
  assert.match(lines, /its own branch, orbit\/fix, started from main, in a worktree that is separate from the main checkout at \/code\/app/);
  assert.match(lines, /Do not switch branches or merge into main yourself/);
  assert.doesNotMatch(folderRunInstructions({ codebase: { id: "cb", name: "App" } }, "/code/app").join("\n"), /its own branch/);
});

test("the app runs, shows and closes a thread through its own folder", async () => {
  const [app, button, host, preload] = await Promise.all(["../src/App.jsx", "../src/CodeGitButton.jsx", "../src/codeHost.js", "../electron/preload.cjs"].map((path) => readFile(new URL(path, import.meta.url), "utf8")));
  assert.match(app, /if \(shouldStartThreadOnBranch\(latest, requestBot, \{ runId, message \}\)\) \{\n\s+const worktree = await startThreadBranch\(bot\.id, runId, requestBot, message\);/, "the branch is decided when a run starts");
  assert.match(app, /workingDirectory: requestBot\.workspace\.startsWith\("~"\) \? undefined : threadFolder\(requestBot\),/);
  assert.match(app, /const liveGit = useLiveGitStatus\(selectedFolder\);/);
  assert.match(app, /<CodeChangesPanel codebase=\{selectedPlace\}/);
  assert.match(app, /const sessionFolder = isCodebase\(sessionOwner\) \? threadFolderById\(sessionOwner, session\.threadId\) : "";/, "a thread's terminal and browser follow it");
  assert.equal((app.match(/if \(!await settleThreadBranch\(botId, (?:bot|thread)\)\) return;/g) || []).length, 2, "both close paths settle the branch first");
  assert.match(app, /keepRoots \?\?= bots\.filter\(isCodebase\)\.flatMap\(ownedWorktreeRoots\);/, "another folder in the same repo may own a saved thread");
  assert.match(app, /void sweepThreadWorktrees\(\{ path: codebase\.workspace, keepRoots \}\);/);
  assert.match(app, /updateBot\(botId, \(bot\) => releaseThreadWorktree\(bot, worktree\.root, \{ base: worktree\.base \}\)\);/);
  assert.match(app, /label: contextCodebase\.branchThreads === true \? "Stop branching every thread" : "Branch every new thread"/);

  assert.match(button, /<span>Merge into \{worktree\.base\}<\/span>/);
  assert.match(button, /disabled=\{busy \|\| !worktreeStatus \|\| worktreeStatus\.state === "clean"\}/);
  assert.match(button, /if \(!discardArmed\) return setDiscardArmed\(true\);/, "discarding a branch takes two clicks");
  assert.match(button, /if \(path && !worktree\) \{\n\s+gitListBranches/, "a thread on its own branch has no branch switcher");

  for (const name of ["createThreadWorktree", "threadWorktreeStatus", "mergeThreadWorktree", "removeThreadWorktree", "sweepThreadWorktrees"]) {
    assert.match(host, new RegExp(`export function ${name}\\(`));
    assert.match(preload, new RegExp(`${name}: \\(request\\) => ipcRenderer\\.invoke\\("outpost:worktree-`));
  }
});

test("merging a cloud thread says where it runs next", () => {
  const cloud = { ...worktree, cloud: true };
  const thread = folder({ worktree: cloud, threadId: "session-1" });
  assert.equal(mergedPlaceNote(thread, cloud), "This thread now runs on your Mac.");
  assert.equal(mergedPlaceNote({ ...thread, runOn: "cloud" }, cloud), "Your next message starts a new cloud machine.");
  const parked = folder({ previousChats: [{ id: "t1", worktree: cloud, messages: [] }] });
  assert.equal(mergedPlaceNote(parked, cloud), "This thread now runs on your Mac.", "the thread was left while it merged");
  assert.equal(mergedPlaceNote(folder({ worktree }), worktree), "", "a local thread did not move");
});

test("a thread moves by its worktree, open or parked, but not while it works", () => {
  const parked = { id: "t1", worktree, threadId: "session-1", status: "idle", messages: [] };
  const conversation = folder({ previousChats: [parked, { id: "t2", messages: [] }], threadId: "session-2" });
  const moved = moveThreadAt(conversation, worktree.root, true);
  assert.equal(moved.previousChats[0].worktree.cloud, true);
  assert.equal(moved.previousChats[0].threadId, null, "the next run starts a new session");
  assert.equal(moved.threadId, "session-2", "the open thread stays");
  assert.equal(moved.runOn, undefined, "moving one thread does not change the folder's choice");
  assert.equal(moveThreadAt(moved, worktree.root, false).previousChats[0].worktree.cloud, undefined);
  const busy = folder({ previousChats: [{ ...parked, status: "working" }] });
  assert.equal(moveThreadAt(busy, worktree.root, true).previousChats[0].worktree.cloud, undefined);
});
