import assert from "node:assert/strict";
import test from "node:test";
import { resolveHarnessPath } from "../electron/code/code-paths.mjs";
import { blockedGitCommand } from "../electron/code/git-policy.mjs";

test("harness paths stay inside the opened codebase", () => {
  const root = "/Users/me/project";
  assert.equal(resolveHarnessPath(root, "src/app.js").relative, "src/app.js");
  assert.equal(resolveHarnessPath(root, ".").relative, ".");
  assert.throws(() => resolveHarnessPath(root, "../secret"), /outside the codebase/);
  assert.throws(() => resolveHarnessPath(root, "/etc/passwd"), /outside the codebase/);
  assert.throws(() => resolveHarnessPath("", "src/app.js"), /Choose a codebase folder first/);
});

test("git write commands are blocked so Changes stays the commit path", () => {
  assert.match(blockedGitCommand("git commit -am 'x'"), /Changes panel/);
  assert.match(blockedGitCommand("git push origin main"), /Changes panel/);
  assert.match(blockedGitCommand("git reset --hard"), /Changes panel/);
  assert.equal(blockedGitCommand("git status"), "");
  assert.equal(blockedGitCommand("git fetch origin"), "", "fetch only updates remote-tracking refs");
  assert.equal(blockedGitCommand("git fetch --all --prune && git log HEAD..origin/main"), "");
  assert.match(blockedGitCommand("git pull"), /Changes panel/);
  assert.equal(blockedGitCommand("npm test"), "");
});
