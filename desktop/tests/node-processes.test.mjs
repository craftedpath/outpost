import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import {
  buildSnapshot,
  describeCommand,
  descendantsOf,
  isOutpostInternal,
  parseElapsed,
  parseGpuClients,
  parseGpuUtilization,
  parseLsofCwd,
  parseLsofListen,
  parseComms,
  parsePsOutput,
  quitNodeProcess,
} from "../electron/code/node-processes.mjs";
import { clearSharedNodeProcesses, sharedNodeProcesses } from "../electron/code/node-processes.mjs";
import { formatBytes, formatPercent, formatUptime, cpuMeterPeak, groupProcesses, meterWidth, outpostUsage, outpostUsageLabel, processLoad, processFolderLabel, userTotals, localServers, processSummaryLabel, splitProcessName } from "../src/codeProcesses.js";

const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
const preload = await readFile(new URL("../electron/preload.cjs", import.meta.url), "utf8");
const main = await readFile(new URL("../electron/main.mjs", import.meta.url), "utf8");

const PS = [
  "    1     0   0.0   1024   10-00:00:00 /sbin/launchd",
  "  100     1   1.0  80000   01:00:00 /Applications/Outpost.app/Contents/MacOS/Outpost",
  "  110   100  12.5  40960   10:00 node /Users/me/.claude/local/claude --print",
  "  120   100   0.0   2048   09:00 /bin/zsh -l",
  "  130   120  20.0 102400   08:00 node /Users/me/app/node_modules/.bin/vite --port 5199",
  "  131   130  64.0  51200   07:59 /Users/me/app/node_modules/@esbuild/darwin-arm64/bin/esbuild --service",
  "  200     1 277.0 1400000 02-01:36:58 node /Users/me/site/node_modules/astro/astro.js build",
  "  300     1   0.5   4096   00:12 bun run dev",
].join("\n");

const IOREG = `+-o AGXAcceleratorG14G  <class AGXAcceleratorG14G>
    | "PerformanceStatistics" = {"Tiler Utilization %"=13,"Device Utilization %"=21,"Renderer Utilization %"=20}
  +-o AGXDeviceUserClient  <class AGXDeviceUserClient>
  |     "AppUsage" = ({"API"="Metal","accumulatedGPUTime"=1000000000},{"API"="Metal","accumulatedGPUTime"=500000000})
  |     "IOUserClientCreator" = "pid 130, node"
  +-o AGXDeviceUserClient  <class AGXDeviceUserClient>
  |     "AppUsage" = ()
  |     "IOUserClientCreator" = "pid 401, WindowServer"
`;

const LSOF = "p130\nfcwd\nn/Users/me/app\np200\nfcwd\nn/Users/me/site\np110\nfcwd\nn/Users/me/app\n";

test("ps rows parse elapsed time, CPU, and resident memory", () => {
  assert.equal(parseElapsed("02-01:36:58"), 2 * 86400 + 3600 + 36 * 60 + 58);
  assert.equal(parseElapsed("10:00"), 600);
  const rows = parsePsOutput(PS);
  assert.equal(rows.length, 8);
  assert.deepEqual(rows[4], { pid: 130, ppid: 120, cpu: 20, memoryBytes: 102400 * 1024, elapsedSeconds: 480, executable: "node", rest: "node /Users/me/app/node_modules/.bin/vite --port 5199" });
});

test("an executable path with spaces still reads as node", () => {
  const herdNode = "/Users/me/Library/Application Support/Herd/config/nvm/versions/node/v26.8.1/bin/node";
  const snapshot = buildSnapshot({
    ps: `  500     1   3.0   2048   00:30 ${herdNode} --test tests/a.test.mjs`,
    comm: `  500 ${herdNode}`,
    selfPid: 1,
  });
  assert.equal(snapshot.processes[0]?.runtime, "node");
  assert.equal(snapshot.processes[0]?.name, "a.test.mjs");
  assert.deepEqual([...parseComms(`  500 ${herdNode}`)], [[500, herdNode]]);
});

test("Node command lines read as the tool that runs", () => {
  assert.equal(describeCommand("node /Users/me/app/node_modules/.bin/vite --port 5199"), "vite --port 5199");
  assert.equal(describeCommand("node /Users/me/site/node_modules/astro/astro.js build"), "astro build");
  assert.equal(describeCommand("node scripts/dev-server.mjs"), "dev-server.mjs");
  assert.equal(describeCommand("bun run dev"), "run dev");
});

test("GPU time and utilization come from the accelerator's user clients", () => {
  assert.deepEqual([...parseGpuClients(IOREG)], [[130, 1_500_000_000], [401, 0]]);
  assert.equal(parseGpuUtilization(IOREG), 21);
  assert.equal(parseGpuUtilization(""), null);
  assert.deepEqual([...parseLsofCwd(LSOF)], [[130, "/Users/me/app"], [200, "/Users/me/site"], [110, "/Users/me/app"]]);
});

test("Outpost's own Node children are internal, but terminal commands are the user's", () => {
  const rows = parsePsOutput(PS);
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  assert.equal(isOutpostInternal(byPid.get(110), byPid, 100), true);
  assert.equal(isOutpostInternal(byPid.get(130), byPid, 100), false);
  assert.equal(isOutpostInternal(byPid.get(200), byPid, 100), false);
  assert.deepEqual(descendantsOf(120, rows), [131, 130]);
});

test("a snapshot lists Node processes, codebase first, with totals and a GPU share", () => {
  const first = buildSnapshot({ ps: PS, ioreg: IOREG, lsof: LSOF, codebase: "/Users/me/app", selfPid: 100, now: 1000 });
  assert.deepEqual(first.processes.map((item) => item.pid), [130, 110, 200, 300]);
  assert.equal(first.processes[0].inCodebase, true);
  assert.equal(first.processes[1].internal, true);
  assert.equal(first.processes[0].gpu, 0, "the first sample has no GPU baseline");
  assert.equal(first.totals.cpu, 310);
  assert.equal(first.gpuUtilization, 21);
  const later = buildSnapshot({
    ps: PS,
    ioreg: IOREG.replace("accumulatedGPUTime\"=500000000", "accumulatedGPUTime\"=750000000"),
    lsof: LSOF,
    codebase: "/Users/me/app",
    selfPid: 100,
    now: 2000,
    previousGpu: first.gpuSample,
  });
  assert.equal(later.processes[0].gpu, 25);
  assert.equal(later.totals.gpu, 25);
});

test("quitting refuses invalid pids and processes that are not Node", async () => {
  await assert.rejects(quitNodeProcess({ pid: 1 }), { code: "INVALID_PID" });
  await assert.rejects(quitNodeProcess({ pid: "abc" }), { code: "INVALID_PID" });
  await assert.rejects(quitNodeProcess({ pid: process.pid, selfPid: process.pid }), { code: "ORBIT_PROCESS" });
});

test("widget helpers format numbers and group processes for the popover", () => {
  assert.equal(formatBytes(1400000 * 1024), "1.3 GB");
  assert.equal(formatBytes(35 * 1024 * 1024), "35 MB");
  assert.equal(formatPercent(277), "277%");
  assert.equal(formatPercent(8.1), "8.1%");
  assert.equal(formatPercent(0), "0%");
  assert.equal(formatUptime(2 * 86400 + 5), "2d");
  assert.equal(formatUptime(480), "8m");
  assert.equal(processFolderLabel("/Users/me/app/packages/web", "/Users/me/app"), "app/packages/web");
  assert.equal(processFolderLabel("/Users/me/site", "/Users/me/app"), "site");
  const snapshot = buildSnapshot({ ps: PS, ioreg: IOREG, lsof: LSOF, codebase: "/Users/me/app", selfPid: 100 });
  assert.deepEqual(groupProcesses(snapshot.processes, "/Users/me/app").map((group) => [group.label, group.entries.map((item) => item.pid)]), [
    ["app", [130]],
    ["Elsewhere", [200, 300]],
  ]);
  assert.deepEqual(groupProcesses(snapshot.processes.filter((item) => !item.inCodebase), "/Users/me/app").map((group) => group.label), ["Running"]);
  assert.deepEqual(userTotals(snapshot.processes), { count: 3, cpu: 297.5, gpu: 0, memoryBytes: (102400 + 1400000 + 4096) * 1024 });
  assert.deepEqual(outpostUsage(snapshot.processes), { count: 1, cpu: 12.5, memoryBytes: 40960 * 1024 });
  assert.equal(outpostUsage([]), null);
  assert.equal(processSummaryLabel(snapshot), "3 Node processes · 298% CPU · 1.4 GB");
  assert.equal(processSummaryLabel({ processes: [], totals: {} }), "No Node processes running");
  assert.deepEqual(splitProcessName("vite --port 5199 --strictPort"), { tool: "vite", args: "--port 5199 --strictPort" });
  assert.deepEqual(splitProcessName(""), { tool: "node", args: "" });
});

test("the process widget sits in the sidebar's foot opposite Settings and talks to the main process over IPC", () => {
  const foot = readFileSync(new URL("../src/SidebarFoot.jsx", import.meta.url), "utf8");
  const menu = readFileSync(new URL("../src/ProcessMenu.jsx", import.meta.url), "utf8");
  assert.match(foot, /<ProcessMenu codebase=\{codebase\} \/>\s*<\/div>/, "last in the row, opposite Settings");
  assert.doesNotMatch(app, /<ProcessMenu /, "one copy, not in the Code header or title band");
  assert.match(menu, /placement: "top-start",[\s\S]{0,140}maxHeight: PANEL_MAX_HEIGHT/, "the panel opens upward from the foot");
  assert.match(preload, /listNodeProcesses: \(request\) => ipcRenderer\.invoke\("outpost:node-processes"/);
  assert.match(preload, /quitNodeProcess: \(request\) => ipcRenderer\.invoke\("outpost:quit-node-process"/);
  assert.match(main, /ipcMain\.handle\("outpost:quit-node-process"/);
});

const LISTEN = "p130\nf16\nn[::1]:5199\nf17\nn127.0.0.1:5199\np110\nf20\nn127.0.0.1:4000\np200\nf16\nn*:4321\nf18\nn127.0.0.1:24678\n";

test("listening sockets become one openable URL per port", () => {
  assert.deepEqual([...parseLsofListen(LISTEN)], [
    [130, [{ port: 5199, url: "http://localhost:5199" }]],
    [110, [{ port: 4000, url: "http://127.0.0.1:4000" }]],
    [200, [{ port: 4321, url: "http://localhost:4321" }, { port: 24678, url: "http://127.0.0.1:24678" }]],
  ]);
});

test("the empty Browser lists the user's local servers, this codebase first, without Outpost's own", () => {
  const snapshot = buildSnapshot({ ps: PS, lsof: LSOF, listening: LISTEN, codebase: "/Users/me/app", selfPid: 100 });
  assert.deepEqual(localServers(snapshot.processes, "/Users/me/app").map((server) => [server.address, server.tool, server.folder, server.inCodebase, server.uptime]), [
    ["localhost:5199", "vite", "app", true, "8m"],
    ["localhost:4321", "astro", "site", false, "2d"],
    ["127.0.0.1:24678", "astro", "site", false, "2d"],
  ]);
  const panel = readFileSync(new URL("../src/CodeBrowserPanel.jsx", import.meta.url), "utf8");
  assert.match(panel, /Enter a URL to open it beside the chat\.<\/p>\s*<BrowserLocalServers/);
  assert.match(app, /<CodeBrowserPanel\s+browserScope=\{session\.sessionId\}\s+codebase=\{sessionCodebase\?\.workspace \|\| ""\}/);
});

test("the panel fills each row with its CPU load and labels Outpost's own use without a bare count", async () => {
  const snapshot = buildSnapshot({ ps: PS, lsof: LSOF, codebase: "/Users/me/app", selfPid: 100 });
  assert.equal(cpuMeterPeak(snapshot.processes), 277, "the busiest user process sets the scale above one core");
  assert.equal(cpuMeterPeak([]), 100);
  assert.equal(meterWidth(277, 277), 100);
  assert.equal(meterWidth(0, 100), 2);
  assert.deepEqual([3, 12, 80].map(processLoad), ["quiet", "busy", "hot"]);
  assert.deepEqual(outpostUsageLabel({ count: 2, cpu: 1.2, memoryBytes: 388 * 1024 * 1024 }), {
    label: "Outpost · 388 MB",
    title: "Outpost's own 2 processes use 1.2% CPU and 388 MB",
  });
  assert.deepEqual(outpostUsageLabel(null), { label: "", title: "" });
  const [menu, styles] = await Promise.all([
    readFile(new URL("../src/ProcessMenu.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/styles.css", import.meta.url), "utf8"),
  ]);
  assert.match(menu, /style=\{\{ "--cpu-fill": `\$\{meterWidth\(item\.cpu, peak\)\}%` \}\}/);
  assert.match(menu, /data-load=\{processLoad\(item\.cpu\)\}/);
  assert.match(menu, /\{\(groups\.length > 0 \|\| !snapshot \|\| error\) && <div className="code-process-menu__list">/, "with nothing running the list section is not rendered at all");
  assert.doesNotMatch(menu, /None of your Node processes/);
  assert.match(menu, /onPointerEnter=\{hoverOpen\}\s*onPointerLeave=\{hoverClose\}/, "hovering the icon opens the panel");
  assert.match(menu, /onPointerEnter=\{holdOpen\}\s*onPointerLeave=\{hoverClose\}/, "the panel stays open while the pointer is over it");
  assert.doesNotMatch(menu, /title=\{summary\}/, "no native tooltip on top of the hover panel");
  assert.doesNotMatch(menu, /\{shown && \(/, "the icon stays while nothing runs");
  assert.match(menu, /const processState = !hasProcesses \? "idle"/, "with nothing running the icon is idle");
  assert.match(menu, /\{hasProcesses && \(\s*<span key=\{wakeCount\} className="sidebar-foot__process-signal"/, "the dot only shows while your processes run, and remounts each time one starts");
  assert.match(styles, /\.sidebar-foot__processes\[data-state=idle\]:not\(:hover\):not\(\.is-active\) \{ color:/, "the idle icon is dimmed");
  assert.match(styles, /\.sidebar-foot__process-dot \{[^}]*animation: sidebar-process-dot/, "the dot pops in (Pop and ping)");
  assert.match(styles, /\.sidebar-foot__process-ring \{[^}]*animation: sidebar-process-ring 700ms/, "one ring pings out from the dot");
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\) \{\s*\.sidebar-foot__process-dot \{ animation: none; \}/);
  assert.match(menu, /\{isIdle \? <IdleMoon \/> :/, "nothing running shows the moon instead of totals, list, and footer");
  assert.match(menu, /<Moon size=\{28\} weight="fill" \/>/);
  assert.match(menu, /<p>All quiet<\/p>/);
  assert.match(styles, /\.popup-menu__surface\.code-process-menu\.is-idle \{ height: 104px; \}/, "the idle panel has one fixed size");
  assert.match(styles, /\.code-process-menu__moon > svg \{[^}]*animation: process-moon-rock 5s/, "the moon rocks");
  assert.match(styles, /\.code-process-menu__star \{[^}]*animation: process-star-twinkle/, "the stars twinkle");
  assert.match(styles, /@media \(prefers-reduced-motion: reduce\) \{\s*\.code-process-menu__moon > svg, \.code-process-menu__star \{ animation: none; \}/);
  assert.match(styles, /\.popup-menu__surface\.code-process-menu \{ width: min\(240px,/, "the hover panel stays tooltip-sized");
  assert.match(styles, /\.popup-menu__surface\.code-process-menu \{[^}]*min-height: 72px;[^}]*justify-content: center;/, "a quiet panel keeps a minimum height with its lines centered");
  assert.match(styles, /\.code-process-menu__row \{[^}]*min-height: 24px;/, "one caption line per process");
  assert.match(menu, /<span>CPU <strong>/, "totals read as one line");
  assert.match(styles, /\.code-process-menu__row::before \{[^}]*width: var\(--cpu-fill, 0%\)/);
  assert.match(styles, /\.code-process-menu__row\[data-load=hot\]::before \{ background: color-mix\(in srgb, var\(--danger\) 16%, transparent\); \}/);
  assert.doesNotMatch(menu, /"--fill"/, "the row meter must not shadow the --fill color token");
});

test("pollers share one process read until it goes stale", async () => {
  clearSharedNodeProcesses();
  let clock = 0;
  let reads = 0;
  const options = { now: () => clock, read: async () => ({ processes: [], read: ++reads }) };
  const [first, second] = await Promise.all([sharedNodeProcesses({ codebase: "/repo", gpu: false }, options), sharedNodeProcesses({ codebase: "/repo", gpu: false }, options)]);
  assert.equal(first, second);
  assert.equal(reads, 1, "concurrent pollers run one read");
  await sharedNodeProcesses({ codebase: "/repo", gpu: true }, options);
  assert.equal(reads, 2, "a read without GPU data cannot answer one that needs it");
  clock = 10_000;
  await sharedNodeProcesses({ codebase: "/repo", gpu: false }, options);
  assert.equal(reads, 3);
  clearSharedNodeProcesses();
  await sharedNodeProcesses({ codebase: "/repo", gpu: false }, options);
  assert.equal(reads, 4, "quitting a process drops the snapshot that still lists it");
  clearSharedNodeProcesses();
});
