#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { _electron } from "playwright";
import { cpuBetween, formatResults, readMemory, readProcesses, summarize } from "./benchmark-app/measure.mjs";
import { CHAT_COUNT, LONG_CHAT_TITLE, chatEnding, chatTitle, writeBenchmarkWorkspace } from "./benchmark-app/workspace.mjs";

/**
 * Measures memory, CPU and speed of the production build in the real app.
 *
 *   npm run benchmark                    build, measure, compare with the saved baseline
 *   npm run benchmark -- --save          also make this result the baseline
 *   npm run benchmark -- --rounds 3      measure more times and take the median
 *   npm run benchmark -- --skip-build    measure dist/client as it is
 *   npm run benchmark -- --css "..."     try a style rule without editing the app
 *
 * It opens invisible windows that never take focus, on a scratch home folder
 * with made-up chats and no accounts, so it cannot reach the user's workspace,
 * and sends no model requests. Results are local to this Mac, in
 * `.benchmark/`, with a screenshot of each measured screen.
 */
const root = fileURLToPath(new URL("../", import.meta.url));
const resultsDir = join(root, ".benchmark");
const baselineFile = join(resultsDir, "baseline.json");
const SAMPLE_MS = 5000;
const SETTLE_MS = 3000;

const { values: options } = parseArgs({
  options: { save: { type: "boolean" }, "skip-build": { type: "boolean" }, rounds: { type: "string", default: "1" }, css: { type: "string", default: "" } },
});
const rounds = Number(options.rounds);
if (!Number.isInteger(rounds) || rounds < 1) throw new Error("--rounds must be a whole number above zero.");
if (options.save && options.css) throw new Error("A result with --css is an experiment, not a baseline.");

async function openApp({ running = false } = {}) {
  const home = mkdtempSync(join(tmpdir(), "outpost-benchmark-"));
  // An unpackaged app uses the development profile, which starts empty because this home has no installed app.
  writeBenchmarkWorkspace({ profile: join(home, "Library", "Application Support", "Orbit Dev"), folder: join(home, "project"), running });
  const missing = join(home, "not-installed");
  let app;
  async function close() {
    if (app) {
      const child = app.process();
      await Promise.race([app.close().catch(() => {}), delay(5000)]);
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
        await delay(500);
      }
    }
    rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  try {
    const started = Date.now();
    app = await _electron.launch({
      cwd: root,
      args: ["-r", join(root, "tests/fixtures/quiet-electron-main.cjs"), join(root, "scripts/benchmark-app/entry.mjs")],
      // Only these variables: no saved secrets, no accounts, and no CLI for Outpost's updaters to find and upgrade.
      env: {
        HOME: home, USER: process.env.USER || "", TMPDIR: tmpdir(), LANG: "en_US.UTF-8", PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
        ORBIT_CLAUDE_CODE_PATH: missing, ORBIT_CODEX_PATH: missing, ORBIT_AGY_PATH: missing,
        OUTPOST_BENCHMARK_RUN: running ? "1" : "0",
      },
    });
    const page = await app.firstWindow();
    // The full thread list arrives after the read-only preview, so the app is usable from here.
    await page.getByTitle(new RegExp(`^${LONG_CHAT_TITLE}`)).first().waitFor({ timeout: 30_000 });
    const launch = Date.now() - started;
    const chatsShown = await app.evaluate(() => globalThis.outpostBenchmark.chatsShownAt()) - started;
    if (options.css) await page.addStyleTag({ content: options.css });
    const devtools = await page.context().newCDPSession(page);
    await devtools.send("Performance.enable");
    return { app, page, devtools, pid: app.process().pid, launch, chatsShown, close };
  } catch (error) {
    await close();
    throw error;
  }
}

async function styleCounts(devtools) {
  const { metrics } = await devtools.send("Performance.getMetrics");
  return Object.fromEntries(metrics.map(({ name, value }) => [name, value]));
}

async function sampleCpu({ pid, devtools }, name) {
  const [before, countsBefore] = [await readProcesses(pid), await styleCounts(devtools)];
  const started = performance.now();
  await delay(SAMPLE_MS);
  const after = await readProcesses(pid);
  const seconds = (performance.now() - started) / 1000;
  const counts = await styleCounts(devtools);
  const cpu = cpuBetween(before, after, seconds);
  return {
    [`${name}: CPU, all (% of a core)`]: cpu.total,
    [`${name}: CPU, window`]: cpu.window,
    [`${name}: CPU, graphics`]: cpu.graphics,
    [`${name}: CPU, main`]: cpu.main,
    [`${name}: style recalcs per second`]: (counts.RecalcStyleCount - countsBefore.RecalcStyleCount) / seconds,
  };
}

/** Memory after a collection, so a result does not depend on when V8 last ran one. */
async function sampleMemory({ app, pid, devtools }, name) {
  await devtools.send("HeapProfiler.collectGarbage");
  const mainHeap = await app.evaluate(() => globalThis.outpostBenchmark.heapBytes());
  await delay(500);
  const { JSHeapUsedSize } = await styleCounts(devtools);
  const memory = await readMemory(pid);
  return {
    [`${name}: memory, all (MB)`]: memory.total,
    [`${name}: memory, main`]: memory.main,
    [`${name}: memory, window`]: memory.window,
    [`${name}: memory, graphics`]: memory.graphics,
    [`${name}: JS heap, main`]: mainHeap / 1024 / 1024,
    [`${name}: JS heap, window`]: JSHeapUsedSize / 1024 / 1024,
  };
}

/** Milliseconds from the click until the chat's last reply is in the page and a frame has been drawn. */
function openChat(page, title) {
  return page.evaluate(async ({ title, ending }) => {
    const row = [...document.querySelectorAll(".codebase-thread__open")].find((item) => item.querySelector(".codebase-thread__title")?.textContent === title);
    if (!row) throw new Error(`${title} is not in the sidebar.`);
    const started = performance.now();
    row.click();
    for (;;) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      if ([...document.querySelectorAll("article p")].some((item) => item.textContent.includes(ending))) break;
      if (performance.now() - started > 15_000) throw new Error(`${title} did not open.`);
    }
    await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
    return performance.now() - started;
  }, { title, ending: chatEnding(title) });
}

async function framesPerSecond(page) {
  return page.evaluate(() => new Promise((resolve) => {
    let frames = 0;
    const started = performance.now();
    requestAnimationFrame(function count(now) {
      frames += 1;
      if (now - started < 1000) requestAnimationFrame(count);
      else resolve(frames / (now - started) * 1000);
    });
  }));
}

async function measureBrowsing() {
  const session = await openApp();
  try {
    const { page, launch, chatsShown } = session;
    await delay(SETTLE_MS);
    const metrics = { "Launch: chats on screen (ms)": chatsShown, "Launch (ms)": launch };
    Object.assign(metrics, await sampleCpu(session, "Idle"), await sampleMemory(session, "Idle"));
    metrics["Long chat: open (ms)"] = await openChat(page, LONG_CHAT_TITLE);
    await delay(1000);
    Object.assign(metrics, await sampleMemory(session, "Long chat"));
    const opened = [];
    for (let index = 0; index < CHAT_COUNT; index += 1) opened.push(await openChat(page, chatTitle(index)));
    metrics["Switch chat (ms)"] = opened;
    await delay(1000);
    Object.assign(metrics, await sampleMemory(session, `After ${CHAT_COUNT} chats`));
    await page.screenshot({ path: join(resultsDir, "chats.png") });
    return metrics;
  } finally {
    await session.close();
  }
}

async function measureRun() {
  const session = await openApp({ running: true });
  try {
    const { app, page, launch, chatsShown } = session;
    await page.locator(".is-shimmer, .work-transcript__status").first().waitFor({ timeout: 10_000 });
    await delay(SETTLE_MS);
    const frames = await framesPerSecond(page);
    // A throttled window would make every CPU number look better than it is.
    if (frames < 30) throw new Error(`The benchmark window is drawing only ${frames.toFixed(0)} frames a second. Wake the display and try again.`);
    const metrics = { "Launch: chats on screen (ms)": chatsShown, "Launch (ms)": launch, "Frames per second": frames };
    Object.assign(metrics, await sampleCpu(session, "Run, waiting"));
    await app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows().find((item) => item.webContents.getURL().endsWith("index.html"));
      globalThis.outpostBenchmark.startRun(window.webContents);
    });
    await delay(1000);
    Object.assign(metrics, await sampleCpu(session, "Run, streaming"));
    await app.evaluate(() => globalThis.outpostBenchmark.stopRun());
    if (!(await page.locator("article").last().innerText()).includes("What changed")) throw new Error("The scripted run did not reach the chat.");
    Object.assign(metrics, await sampleMemory(session, "Run, streaming"));
    await page.screenshot({ path: join(resultsDir, "run.png") });
    return metrics;
  } finally {
    await session.close();
  }
}

if (process.platform !== "darwin") throw new Error("The benchmark reads macOS process memory, so it runs on a Mac only.");
if (!options["skip-build"]) {
  const build = spawnSync(process.execPath, [join(root, "node_modules/vite/bin/vite.js"), "build", "--logLevel", "warn"], { cwd: root, stdio: "inherit" });
  if (build.status !== 0) process.exit(build.status || 1);
}

mkdirSync(resultsDir, { recursive: true });
const measured = [];
for (let round = 1; round <= rounds; round += 1) {
  console.log(`Round ${round} of ${rounds}`);
  // One app at a time: two would share the processor and graphics chip.
  measured.push(await measureBrowsing(), await measureRun());
}
const metrics = summarize(measured);
const result = { measuredAt: new Date().toISOString(), version: JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version, processor: cpus()[0]?.model, rounds, ...(options.css ? { css: options.css } : {}), metrics };
const baseline = existsSync(baselineFile) ? JSON.parse(readFileSync(baselineFile, "utf8")) : null;
writeFileSync(join(resultsDir, "latest.json"), `${JSON.stringify(result, null, 2)}\n`);
if (options.save) writeFileSync(baselineFile, `${JSON.stringify(result, null, 2)}\n`);
if (baseline) console.log(`Baseline: ${baseline.version}, ${baseline.measuredAt}, ${baseline.rounds} rounds`);
console.log(`\n${formatResults(metrics, baseline?.metrics)}\n`);
console.log(options.save ? "Saved as the baseline." : "Saved in .benchmark/latest.json.");
