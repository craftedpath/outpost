import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const cwd = fileURLToPath(new URL("../../", import.meta.url));
const checkout = existsSync(resolve(cwd, ".git"));

// Include new files before staging. Never print matching lines or private terms in CI.
function matches(...args) {
  const result = spawnSync("git", ["grep", "--untracked", "-I", ...args, "--", "."], { cwd, encoding: "utf8" });
  if (result.error) throw result.error;
  if (result.status === 1) return [];
  assert.equal(result.status, 0, "Could not scan repository files with git grep");
  return result.stdout.trimEnd().split("\n");
}

test("examples use generic home paths and omit account numbers", { skip: !checkout }, () => {
  const paths = matches("-n", "-o", "-E", "/Users/[[:alnum:]_.-]+|[0-9]{3}-[0-9]{3}-[0-9]{4}");
  const locations = paths
    .filter((hit) => !hit.match(/:\/Users\/(dev|e|me|qa|test|x|you)$/))
    .map((hit) => hit.slice(0, hit.lastIndexOf(":")));
  assert.deepEqual(locations, [], "Replace personal paths or account numbers at " + locations.join(", "));
});

test("repository text excludes locally configured private names", { skip: !checkout }, (t) => {
  const path = execFileSync("git", ["rev-parse", "--git-path", "info/outpost-private-terms"], { cwd, encoding: "utf8" }).trim();
  if (!existsSync(resolve(cwd, path))) return t.skip("No local private terms configured");
  const files = matches("-l", "-i", "-w", "-F", "-f", path);
  assert.deepEqual(files, [], "Replace private names in " + files.join(", "));
});
