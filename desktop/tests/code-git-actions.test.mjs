import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  branchNameFromMessage,
  CODE_GIT_ACTIONS,
  codeGitActionEnabled,
  codeGitMenuActions,
  codeGitMenuCommitActions,
  commitPushPlan,
  commitPushProgressToast,
  commitPushResultToast,
  DEFAULT_CODE_GIT_ACTION,
  gitActionToast,
  gitToastDurationMs,
  GIT_TOAST_ERROR_MS,
  GIT_TOAST_MS,
  resolveCodeGitAction,
} from "../src/codeGitActions.js";

const dirty = { files: [{ path: "src/app.js" }], branch: { name: "main", ahead: 0, detached: false } };
const ahead = { files: [], branch: { name: "main", ahead: 2, detached: false } };
const clean = { files: [], branch: { name: "main", ahead: 0, detached: false } };

test("the header Git button names the branch and folds the commit actions and branch list into one menu", async () => {
  const [button, styles] = await Promise.all([
    readFile(new URL("../src/CodeGitButton.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
  ]);
  assert.match(button, /className="workspace-header__git-name">\{busyLabel \|\| current \|\| "No branch"\}<\/span>/);
  assert.match(button, /\{changesOpen \? "Hide changes" : "View changes"\}/, "the menu opens with the Changes toggle");
  assert.match(button, /\[action, \.\.\.codeGitMenuCommitActions\(action\.id\)\]\.map/, "the last-used action leads the commit actions");
  assert.match(button, /"aria-keyshortcuts": runKeyshortcuts/);
  assert.match(button, /\{dirty && <span className="code-git-menu__hint">Commit to switch<\/span>\}/, "uncommitted work is a quiet hint on the Branch label, not a warning row");
  assert.match(button, /gitCreateBranch\(\{ path, name \}\) : await gitSwitchBranch\(\{ path, name \}\)/);
  assert.match(styles, /@container workspace \(max-width: 560px\) \{\n  \.workspace-header__actions \.icon-button\.workspace-header__git \.workspace-header__git-name \{ display: none; \}/, "a narrow header keeps the icon and +/- and drops the name");
  assert.doesNotMatch(styles, /code-git-action__run/, "the old Commit split button is gone");
});

test("the Git menu lists commit actions without the Create Branch ones, which branch search covers", () => {
  assert.deepEqual(codeGitMenuCommitActions("commit-push").map((item) => item.id), ["commit", "commit-pr"]);
  assert.deepEqual(codeGitMenuCommitActions("create-branch").map((item) => item.id), ["commit-push", "commit", "commit-pr"]);
});

test("the default git action is Commit & Push and the menu omits the current choice", () => {
  assert.equal(resolveCodeGitAction().id, DEFAULT_CODE_GIT_ACTION);
  assert.equal(resolveCodeGitAction("commit-push").label, "Commit & Push");
  assert.deepEqual(codeGitMenuActions("commit-push").map((item) => item.label), [
    "Create Branch & Commit",
    "Create Branch, Commit & Push",
    "Create Branch",
    "Commit",
    "Commit & Create PR",
  ]);
  assert.equal(CODE_GIT_ACTIONS.length, 6);
  assert.ok(!codeGitMenuActions("commit").some((item) => item.id === "commit"));
});

test("commit actions need changes, push variants can run when the branch is ahead", () => {
  assert.equal(codeGitActionEnabled("commit", dirty), true);
  assert.equal(codeGitActionEnabled("commit", clean), false);
  assert.equal(codeGitActionEnabled("commit-push", dirty), true);
  assert.equal(codeGitActionEnabled("commit-push", ahead), true);
  assert.equal(codeGitActionEnabled("commit-push", clean), false);
  assert.equal(codeGitActionEnabled("commit-pr", ahead), true);
  assert.equal(codeGitActionEnabled("create-branch", clean), true);
  assert.equal(codeGitActionEnabled("create-branch-commit", clean), false);
  assert.equal(codeGitActionEnabled("create-branch", null), false);
});

test("branch names slug the generated commit subject", () => {
  assert.equal(branchNameFromMessage("Add the split git button"), "add-the-split-git-button");
  assert.equal(branchNameFromMessage(""), "");
});

test("git write results become success or error toast copy", () => {
  assert.deepEqual(gitActionToast("commit-push", { notice: "Committed abc1234 · Pushed to origin/main" }), {
    tone: "success",
    title: "Commit & Push",
    detail: "Committed abc1234 · Pushed to origin/main",
  });
  assert.deepEqual(gitActionToast("commit-push", { error: "Push failed.", notice: "Committed abc1234" }), {
    tone: "error",
    title: "Commit & Push failed",
    detail: "Committed abc1234 · Push failed.",
  });
  assert.equal(gitActionToast("commit", {}), null);
  assert.equal(gitToastDurationMs(""), GIT_TOAST_MS);
  assert.equal(gitToastDurationMs("Push failed."), GIT_TOAST_ERROR_MS);
});

test("Cmd+P explains every case where Commit & Push has nothing to do", () => {
  const ok = (status) => ({ ok: true, ...status });
  assert.deepEqual(commitPushPlan(ok(dirty)), { run: true });
  assert.deepEqual(commitPushPlan(ok(ahead)), { run: true });

  const upToDate = commitPushPlan(ok({ files: [], branch: { name: "main", upstream: "origin/main", ahead: 0 } }));
  assert.equal(upToDate.run, false);
  assert.equal(upToDate.toast.title, "Nothing to push");
  assert.equal(upToDate.toast.detail, "No changes to commit, and main is up to date with origin/main.");
  assert.equal(commitPushPlan(ok(clean)).toast.detail, "No changes to commit on main.");

  assert.equal(commitPushPlan(ok({ files: [{ path: "a" }], branch: { detached: true } })).toast.title, "Not on a branch");
  assert.equal(commitPushPlan({ ok: false, code: "NOT_A_REPO", error: "x" }).toast.title, "Not a Git repository");
  assert.deepEqual(commitPushPlan({ ok: false, error: "boom" }).toast, { tone: "error", title: "Could not read Git status", detail: "boom" });
  assert.equal(commitPushPlan(null).toast.detail, "Try again in a moment.");
});

test("Cmd+P shows progress, then names the branch it pushed to", () => {
  assert.deepEqual(commitPushProgressToast(dirty), { tone: "neutral", title: "Committing and pushing…", detail: "main", pending: true });
  assert.equal(commitPushProgressToast(ahead).title, "Pushing…");

  const branch = { name: "main", upstream: "origin/main" };
  assert.deepEqual(
    commitPushResultToast({ commit: { hash: "a1b2c3d", message: "Fix icons" }, push: { upstream: "origin/main" }, branch }),
    { tone: "success", title: "Pushed to origin/main", detail: "Fix icons · a1b2c3d" },
  );
  assert.equal(commitPushResultToast({ push: { upstream: "origin/main" }, aheadBefore: 2, branch }).title, "Pushed 2 commits to origin/main");
  assert.equal(commitPushResultToast({ push: { upstream: "origin/main" }, aheadBefore: 1, branch }).title, "Pushed 1 commit to origin/main");
  assert.equal(commitPushResultToast({ push: { upstream: "origin/feature" }, branch: { name: "feature" } }).title, "Pushed to origin/feature");
});

test("Cmd+P failures say what happened and whether the commit was saved", () => {
  const branch = { name: "main", upstream: "origin/main" };
  const commit = { hash: "a1b2c3d", message: "Fix icons" };
  assert.deepEqual(commitPushResultToast({ stage: "commit", error: "hook failed", branch }), { tone: "error", title: "Commit failed", detail: "hook failed" });
  assert.deepEqual(
    commitPushResultToast({ commit, stage: "push", branch, error: " ! [rejected] main -> main (fetch first)" }),
    { tone: "error", title: "Pull first", detail: "origin/main has commits you don't have. Commit a1b2c3d is saved locally." },
  );
  assert.equal(commitPushResultToast({ stage: "push", branch, error: "fatal: Authentication failed for 'https://x'" }).detail, "Git couldn't sign in to the remote. Check your Git credentials.");
  assert.equal(commitPushResultToast({ commit, stage: "push", branch: { name: "main" }, error: "fatal: No configured push destination." }).detail, "This repository has no remote to push to. Commit a1b2c3d is saved locally.");
  assert.deepEqual(commitPushResultToast({ stage: "push", branch, error: "weird" }), { tone: "error", title: "Push failed", detail: "weird" });
});

test("Cmd+P runs Commit & Push without changing the header button's action", async () => {
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  const shortcut = app.slice(app.indexOf("runCommitPushRef.current = async () => {"), app.indexOf("function openWorkspaceProject("));
  assert.match(shortcut, /const result = await gitStatus\(\{ path: selectedFolder \}\);/);
  assert.match(shortcut, /if \(!plan\.run\) \{\n      flashNotice\(plan\.toast\);/);
  assert.match(shortcut, /title: "Git is still working"/);
  assert.match(app, /if \(rememberAction\) setPreferences\(\(current\) => \(\{ \.\.\.current, codeGitAction: action\.id \}\)\);/);
  assert.match(app, /progress: showProgress \? commitPushProgressToast\(status\) : null/);
  assert.match(app, /toast: commitPush \? commitPushResultToast\(\{ commit: committed, push: pushed, aheadBefore: status\?\.branch\?\.ahead, branch: status\?\.branch \}\) : null/);
  assert.match(app, /const gitToast = codeGitAction\.kind\n    \? codeGitAction\.progress \|\| null\n    : codeGitAction\.toast \|\| gitActionToast\(preferences\.codeGitAction, codeGitAction\);/);
  assert.match(app, /\{gitToast\.pending && <CircleNotch size=\{16\} className="is-spinning" aria-hidden="true" \/>\}/);
});

test("Git menu branch rows lead with the current branch and lock while there are changes", async () => {
  const { branchSearchRows, newBranchName } = await import("../src/codeChanges.js");
  const branches = [{ name: "main" }, { name: "feature" }, { name: "fix-menu" }];
  assert.deepEqual(branchSearchRows({ branches, current: "feature" }).map((row) => [row.name, row.disabled]), [["feature", true], ["main", false], ["fix-menu", false]]);
  assert.ok(branchSearchRows({ branches, current: "main", dirty: true }).every((row) => row.disabled));
  assert.deepEqual(branchSearchRows({ branches, current: "main", query: "MENU" }).map((row) => row.name), ["fix-menu"]);
  assert.equal(newBranchName("Orbit/Git Button", branches), "orbit-git-button", "previews the name gitCreateBranch will make");
  assert.equal(newBranchName("main", branches), "");
  assert.equal(newBranchName("  ", branches), "");
});
