import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join, normalize, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const IMPORT = /^\s*(?:import|export)\s[^;]*?from\s+["']([^"']+)["']|^\s*import\s+["']([^"']+)["']/gm;
const NODE_BUILTIN = /^node:|^(?:fs|path|os|child_process|module|url|crypto|util|stream|events|http|https|net|zlib|worker_threads)(?:\/|$)/;

/**
 * Follows relative imports from every renderer source file and returns each
 * chain that reaches a Node built-in inside an Electron module. Vite stubs
 * Node built-ins for the browser, so a named import from one fails the
 * production build (`npm run build`, and with it the macOS release).
 */
async function nodeImportsReachableFromRenderer() {
  const entries = (await readdir(join(root, "src"), { recursive: true }))
    .filter((file) => /\.(?:m?js|jsx)$/.test(file) && !/\.test\./.test(file))
    .map((file) => join(root, "src", file));
  const visited = new Set();
  const found = [];
  async function walk(file, chain) {
    if (visited.has(file)) return;
    visited.add(file);
    const source = await readFile(file, "utf8").catch(() => null);
    if (source === null) return;
    for (const match of source.matchAll(IMPORT)) {
      const specifier = match[1] || match[2];
      if (NODE_BUILTIN.test(specifier)) {
        if (relative(root, file).startsWith("electron")) found.push([...chain, file].map((item) => relative(root, item)).concat(specifier).join(" -> "));
        continue;
      }
      if (specifier.startsWith(".")) await walk(normalize(join(dirname(file), specifier)), [...chain, file]);
    }
  }
  for (const entry of entries) await walk(entry, []);
  return found;
}

test("renderer code never reaches an Electron module that imports Node built-ins", async () => {
  assert.deepEqual(await nodeImportsReachableFromRenderer(), []);
});

test("canvas shapes come from the browser-safe data module", async () => {
  for (const file of ["electron/workspace/teammate-tools.mjs", "electron/workspace/teammate-mcp.mjs"]) {
    const source = await readFile(join(root, file), "utf8");
    assert.doesNotMatch(source, /from "\.\.\/canvases\/canvas-manager\.mjs"/, `${file} must not import canvas-manager.mjs`);
  }
});
