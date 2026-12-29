import assert from "node:assert/strict";
import { existsSync, globSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = fileURLToPath(new URL("../../", import.meta.url));
const rulesDir = `${root}.ai/rules/`;
const ruleFiles = readdirSync(rulesDir).filter((name) => name.endsWith(".md") && name !== "index.md").sort();
const read = (name) => readFileSync(rulesDir + name, "utf8");
const pathsOf = (text) => [...text.split("\n---\n")[0].matchAll(/^ {2}- '?([^'\n]+)'?$/gm)].map((match) => match[1]);
/** "a/{b,c/{d,e}}" as a/b, a/c/d and a/c/e, so a dead name inside braces is caught too. */
function expandBraces(pattern) {
  const inner = pattern.match(/\{([^{}]*)\}/);
  if (!inner) return [pattern];
  return inner[1].split(",").flatMap((part) => expandBraces(pattern.replace(inner[0], part)));
}

test("the rule index has one row per rule file, with that file's own globs", () => {
  const rows = read("index.md").split("\n").filter((line) => line.startsWith("| ") && line.includes(".ai/rules/")).sort();
  const expected = ruleFiles.map((name) => `| ${pathsOf(read(name)).map((path) => `\`${path}\``).join(", ")} | .ai/rules/${name} |`).sort();
  assert.deepEqual(rows, expected);
});

test("rule globs and the files rules name still exist", () => {
  const missing = [];
  for (const name of ruleFiles) {
    const text = read(name);
    for (const glob of pathsOf(text).flatMap(expandBraces)) {
      if (!globSync(glob, { cwd: root, exclude: (path) => String(path).includes("node_modules") }).length) missing.push(`${name}: glob ${glob}`);
    }
    for (const [, file] of text.matchAll(/`((?:desktop\/|site\/)?(?:src|electron|scripts|tests)\/[\w./-]+\.(?:jsx?|tsx?|mjs|cjs|css))`/g)) {
      if (!existsSync(root + file) && !existsSync(`${root}desktop/${file}`)) missing.push(`${name}: ${file}`);
    }
  }
  assert.deepEqual(missing, []);
});
