/**
 * The canvas eval: measures whether changes to the canvas skill, SDK, or
 * present_canvas tool make agents build better canvases.
 *
 *   npm run canvas:eval -- baseline [--dir <canvases folder>] [--name saved-canvases]
 *       Scores every saved canvas (free). Also proves SDK changes still compile them.
 *   npm run canvas:eval -- generate --name after [--variant current|before] [--cases a,b] [--model sonnet] [--yes]
 *       Asks Claude Code (`claude -p`) to build each case. Prints the call count and
 *       does nothing without --yes, because each case is one model call.
 *   npm run canvas:eval -- score --name after
 *   npm run canvas:eval -- compare before after
 *
 * Runs land in `.canvas-eval/<name>/`: one JSON per case, `run.json` with
 * scores, and `history.jsonl` across runs.
 */
import { spawn } from "node:child_process";
import { appendFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { CANVAS_EVAL_CASES } from "./canvas-eval/cases.mjs";
import { scoreCanvas } from "./canvas-eval-score.mjs";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const OUT = join(ROOT, ".canvas-eval");
const DEFAULT_CANVAS_DIR = join(homedir(), "Library", "Application Support", "Orbit", "canvases");

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    name: { type: "string" },
    dir: { type: "string" },
    variant: { type: "string", default: "current" },
    cases: { type: "string" },
    model: { type: "string", default: "sonnet" },
    parallel: { type: "string", default: "4" },
    yes: { type: "boolean", default: false },
  },
});

const command = positionals[0];

function mean(values) {
  return values.length ? Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10 : 0;
}

async function readJson(path, fallback = null) {
  try { return JSON.parse(await readFile(path, "utf8")); } catch { return fallback; }
}

async function pool(items, size, task) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index], index);
    }
  }));
  return results;
}

async function record(name, summary) {
  await mkdir(OUT, { recursive: true });
  await appendFile(join(OUT, "history.jsonl"), `${JSON.stringify({ name, at: new Date().toISOString(), ...summary })}\n`);
}

function warningFamilies(results) {
  const counts = new Map();
  for (const result of results) {
    for (const check of result.checks || []) {
      if (check.id !== "content" || !check.detail) continue;
      for (const warning of check.detail.split(" | ")) {
        const family = warning.replace(/"[^"]*"/g, "\"…\"").replace(/\d+/g, "N").slice(0, 90);
        counts.set(family, (counts.get(family) || 0) + 1);
      }
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 10);
}

/** Scores every saved canvas with its saved datasets and plan, if it has them. */
async function baseline() {
  const dir = resolve(options.dir || DEFAULT_CANVAS_DIR);
  const name = options.name || "saved-canvases";
  const files = (await readdir(dir)).filter((file) => file.endsWith(".canvas.tsx")).sort();
  console.log(`Scoring ${files.length} canvases in ${dir}`);
  const results = await pool(files, 4, async (file) => {
    const base = join(dir, file.replace(/\.canvas\.tsx$/, ""));
    const [source, manifest, data] = await Promise.all([readFile(join(dir, file), "utf8"), readJson(`${base}.canvas.json`, {}), readJson(`${base}.canvas.datasets.json`, null)]);
    const result = await scoreCanvas({ source, shape: manifest?.shape, question: manifest?.question, datasets: data?.datasets || {} });
    return { file, title: manifest?.title || file, ...result };
  });
  const summary = {
    kind: "baseline",
    canvases: results.length,
    mean: mean(results.map((result) => result.score)),
    failedToCompile: results.filter((result) => result.error).map((result) => ({ file: result.file, error: result.error.split("\n")[0].slice(0, 200) })),
    meanWarnings: mean(results.map((result) => (result.checks.find((item) => item.id === "content")?.detail || "").split(" | ").filter(Boolean).length)),
    commonWarnings: warningFamilies(results),
  };
  await mkdir(join(OUT, name), { recursive: true });
  await writeFile(join(OUT, name, "run.json"), JSON.stringify({ summary, results }, null, 2));
  await record(name, { kind: summary.kind, mean: summary.mean, canvases: summary.canvases, failedToCompile: summary.failedToCompile.length });
  console.log(JSON.stringify(summary, null, 2));
}

/** What the agent sees: the canvas skill, the tool description, and the SDK types, as of the chosen variant. */
async function contextFor(variant) {
  if (variant === "before") {
    const folder = join(ROOT, "scripts", "canvas-eval", "before");
    return {
      skill: await readFile(join(folder, "SKILL.md"), "utf8"),
      tool: await readFile(join(folder, "present-canvas.txt"), "utf8"),
      types: await readFile(join(folder, "canvas-sdk.d.ts"), "utf8"),
      datasets: false,
    };
  }
  const { PRESENT_CANVAS_DESCRIPTION } = await import("../electron/workspace/teammate-tools.mjs");
  const skillDir = join(ROOT, ".outpost", "skills", "canvas");
  const references = await readdir(join(skillDir, "references")).catch(() => []);
  const examples = await Promise.all(references.filter((file) => file.endsWith(".md")).sort().map(async (file) => `\n\n--- references/${file} ---\n${await readFile(join(skillDir, "references", file), "utf8")}`));
  return {
    skill: (await readFile(join(skillDir, "SKILL.md"), "utf8")) + examples.join(""),
    tool: PRESENT_CANVAS_DESCRIPTION,
    types: await readFile(join(ROOT, "electron", "canvases", "canvas-sdk.d.ts"), "utf8"),
    datasets: true,
  };
}

function promptFor(testCase, context) {
  const data = JSON.stringify(testCase.datasets, null, 2);
  const dataNote = context.datasets
    ? `You already gathered this data. It is passed to present_canvas as datasets with these names:\n${data}`
    : `You already gathered this data:\n${data}`;
  const fields = context.datasets
    ? "{ \"title\": string, \"id\": string, \"question\": string, \"shape\": string, \"canvas_source\": string }"
    : "{ \"title\": string, \"id\": string, \"canvas_source\": string }";
  return `You are Outpost's agent. The user asked: "${testCase.prompt}"

${dataNote}

Build the canvas by following the canvas skill and the present_canvas tool below. Reply with only one JSON object, the present_canvas arguments: ${fields}. No other text.

=== present_canvas tool ===
${context.tool}

=== canvas skill ===
${context.skill}

=== orbit/canvas types ===
${context.types}`;
}

function runClaude(prompt, model) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn("claude", ["-p", "--output-format", "json", "--model", model, "--max-turns", "1"], { stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) return reject(new Error(stderr.trim() || `claude exited with ${code}`));
      try {
        const envelope = JSON.parse(stdout);
        resolvePromise(String(envelope.result || ""));
      } catch {
        resolvePromise(stdout);
      }
    });
    child.stdin.end(prompt);
  });
}

function parseArguments(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  return JSON.parse(body);
}

function selectedCases() {
  const wanted = options.cases ? new Set(options.cases.split(",").map((item) => item.trim())) : null;
  return CANVAS_EVAL_CASES.filter((testCase) => !wanted || wanted.has(testCase.id));
}

async function generate() {
  const name = options.name || `${options.variant}-${Date.now()}`;
  const cases = selectedCases();
  console.log(`${cases.length} model call${cases.length === 1 ? "" : "s"} with Claude Code (${options.model}), variant "${options.variant}", into .canvas-eval/${name}/.`);
  if (!options.yes) {
    console.log("Nothing ran. Add --yes to make the calls.");
    return;
  }
  const context = await contextFor(options.variant);
  const dir = join(OUT, name);
  await mkdir(dir, { recursive: true });
  await pool(cases, Number(options.parallel) || 4, async (testCase) => {
    const started = Date.now();
    try {
      const reply = await runClaude(promptFor(testCase, context), options.model);
      const args = parseArguments(reply);
      await writeFile(join(dir, `${testCase.id}.json`), JSON.stringify({ case: testCase.id, variant: options.variant, model: options.model, seconds: Math.round((Date.now() - started) / 1000), arguments: args }, null, 2));
      console.log(`  ${testCase.id}: done in ${Math.round((Date.now() - started) / 1000)} s`);
    } catch (error) {
      await writeFile(join(dir, `${testCase.id}.json`), JSON.stringify({ case: testCase.id, variant: options.variant, error: String(error.message || error) }, null, 2));
      console.log(`  ${testCase.id}: failed (${String(error.message || error).slice(0, 160)})`);
    }
  });
}

async function score() {
  const name = options.name || positionals[1];
  if (!name) throw new Error("Pass --name of a generated run.");
  const dir = join(OUT, name);
  const results = [];
  for (const testCase of selectedCases()) {
    const output = await readJson(join(dir, `${testCase.id}.json`));
    if (!output?.arguments) {
      results.push({ case: testCase.id, score: 0, error: output?.error || "No output", checks: [] });
      continue;
    }
    const args = output.arguments;
    const result = await scoreCanvas({
      source: args.canvas_source || "",
      shape: args.shape || "",
      question: args.question || "",
      offered: testCase.datasets,
      expect: testCase.expect,
    });
    results.push({ case: testCase.id, ...result });
  }
  const summary = { kind: "cases", mean: mean(results.map((result) => result.score)), cases: Object.fromEntries(results.map((result) => [result.case, result.score])), commonWarnings: warningFamilies(results) };
  await writeFile(join(dir, "run.json"), JSON.stringify({ summary, results }, null, 2));
  await record(name, { kind: "cases", mean: summary.mean, cases: summary.cases });
  console.log(JSON.stringify(summary, null, 2));
  for (const result of results) {
    const failing = (result.checks || []).filter((item) => item.pass < 1).map((item) => `${item.id}${item.detail ? `: ${item.detail.slice(0, 140)}` : ""}`);
    console.log(`\n${result.case}  ${result.score}${result.error ? `  ERROR ${result.error.slice(0, 160)}` : ""}`);
    for (const line of failing) console.log(`  - ${line}`);
  }
}

async function compare() {
  const [, left, right] = positionals;
  const a = await readJson(join(OUT, left, "run.json"));
  const b = await readJson(join(OUT, right, "run.json"));
  if (!a || !b) throw new Error("Score both runs first.");
  console.log(`${left}: ${a.summary.mean}   ${right}: ${b.summary.mean}   change: ${Math.round((b.summary.mean - a.summary.mean) * 10) / 10}`);
  for (const id of Object.keys({ ...a.summary.cases, ...b.summary.cases })) {
    const before = a.summary.cases?.[id] ?? 0;
    const after = b.summary.cases?.[id] ?? 0;
    console.log(`  ${id.padEnd(18)} ${String(before).padStart(5)} -> ${String(after).padStart(5)}  (${after - before >= 0 ? "+" : ""}${Math.round((after - before) * 10) / 10})`);
  }
}

const commands = { baseline, generate, score, compare };
if (!commands[command]) {
  console.log("Usage: npm run canvas:eval -- baseline | generate | score | compare");
  process.exitCode = 1;
} else {
  await commands[command]();
}
