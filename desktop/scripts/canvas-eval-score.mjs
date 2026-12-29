/**
 * Scores one canvas the way the canvas eval does: does it compile with its
 * datasets, does it carry a plan, does it pass the content checks for its
 * shape, does it read its numbers from data, and does it use what the case
 * expects. Deterministic and free: no model calls.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CANVAS_SHAPES, createCanvasManager, lintCanvasSource } from "../electron/canvases/canvas-manager.mjs";
import { datasetReferences } from "../electron/canvases/canvas-data.mjs";

/** Each check's share of the score. Compiling is a gate: a canvas that fails it scores 0. */
export const CHECK_WEIGHTS = {
  compiles: 0,
  plan: 1,
  content: 4,
  data: 2,
  expected: 2,
};

const CONTENT_WARNING_BUDGET = 4;

function check(id, label, pass, detail = "") {
  return { id, label, weight: CHECK_WEIGHTS[id], pass: Math.max(0, Math.min(1, Number(pass))), detail };
}

/** Components a canvas renders, read from its JSX tags. */
export function usedComponents(source) {
  return [...new Set([...String(source || "").matchAll(/<([A-Z][A-Za-z0-9]*)\b/g)].map((match) => match[1]))];
}

/**
 * Returns { score, checks, warnings, error }. `datasets` are the datasets the
 * canvas was saved with. `offered` is the data an eval case gave the agent:
 * the agent passes only what it reads, so only those datasets are kept, or
 * all of them when it reads none. `expect.components` lists components the
 * case needs; `expect.anyOf` lists groups where one is enough.
 */
export async function scoreCanvas({ source, shape = "", question = "", datasets: saved = null, offered = null, expect = {}, rootDir = null }) {
  // The frozen "before" skill and canvases saved before the Nov 2026 rename import the SDK as orbit/artifact.
  source = String(source || "").replace(/(["'])orbit\/artifact\1/g, "$1orbit/canvas$1");
  const read = datasetReferences(source);
  // An agent passes only the data it reads. A plan or map that writes its nodes directly passes none; any other
  // shape that reads nothing keeps all of it, so the data check can flag numbers copied into the source.
  const keepUnread = !["plan", "map"].includes(shape);
  const datasets = saved || (offered
    ? (read.some((name) => Object.hasOwn(offered, name))
      ? Object.fromEntries(read.filter((name) => Object.hasOwn(offered, name)).map((name) => [name, offered[name]]))
      : keepUnread ? offered : {})
    : {});
  const ownRoot = !rootDir;
  const root = rootDir || await mkdtemp(join(tmpdir(), "outpost-canvas-eval-"));
  try {
    const manager = createCanvasManager({ rootDir: root });
    let warnings = [];
    try {
      const saved = await manager.save({ id: `eval-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, title: "Eval", source, datasets, question, shape: CANVAS_SHAPES.includes(shape) ? shape : undefined });
      warnings = saved.warnings;
    } catch (error) {
      return { score: 0, checks: [check("compiles", "Compiles with its datasets", 0, String(error.message || error).split("\n").slice(0, 3).join(" "))], warnings: [], error: String(error.message || error) };
    }
    const content = lintCanvasSource(source, { shape, question, datasets });
    const references = read;
    const datasetNames = Object.keys(datasets || {});
    const inlineWarning = content.some((warning) => /inlines an array/.test(warning));
    // Plans and maps are structure, not numbers: writing Board nodes from the data is fine as long as nothing large is inlined.
    const structural = ["plan", "map"].includes(shape);
    const dataPass = datasetNames.length && !structural ? (references.length ? 1 : 0) : (inlineWarning ? 0 : 1);
    const used = usedComponents(source);
    const required = expect.components || [];
    const groups = expect.anyOf || [];
    const expectedTotal = required.length + groups.length;
    const expectedHits = required.filter((name) => used.includes(name)).length + groups.filter((group) => group.some((name) => used.includes(name))).length;
    const missing = [...required.filter((name) => !used.includes(name)), ...groups.filter((group) => !group.some((name) => used.includes(name))).map((group) => group.join(" or "))];
    const checks = [
      check("compiles", "Compiles with its datasets", 1),
      check("plan", "States its question and shape", (question ? 0.5 : 0) + (CANVAS_SHAPES.includes(shape) ? 0.5 : 0)),
      check("content", "Passes the content checks for its shape", 1 - content.length / CONTENT_WARNING_BUDGET, content.join(" | ")),
      check("data", "Reads numbers from datasets instead of copying them", dataPass, dataPass < 1 ? (inlineWarning ? "Large data is inlined in the source." : "Datasets were passed but the canvas never calls useDataset.") : ""),
      check("expected", "Uses what the case needs", expectedTotal ? expectedHits / expectedTotal : 1, missing.length ? `Missing ${missing.join(", ")}` : ""),
    ];
    const total = checks.reduce((sum, item) => sum + item.weight, 0);
    const earned = checks.reduce((sum, item) => sum + item.weight * item.pass, 0);
    return { score: Math.round((earned / total) * 1000) / 10, checks, warnings, error: null };
  } finally {
    if (ownRoot) await rm(root, { recursive: true, force: true });
  }
}
