import { app, safeStorage, session } from "electron";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createPiHost } from "../electron/ai/pi-host.mjs";
import { runPiAgent } from "../electron/ai/pi-session.mjs";
import { readDarwinKeychain } from "../electron/settings-migrate.mjs";
import { createElectronBrowser } from "../electron/computers/electron-browser.mjs";
import { createBrowserHarnessRuntime } from "../electron/computers/browser-harness-runtime.mjs";
import { createBrowserScriptRunner } from "../electron/computers/browser-script.mjs";
import { createBrowserToolRuntime } from "../electron/computers/browser-tools.mjs";
import {
  createCuaService,
  compactCuaRuntime,
} from "../electron/computers/cua-service.mjs";
import {
  createJevCompletionRuntime,
  createJevCompletionVerifier,
} from "../electron/computers/jev-browser.mjs";
import { liveBrowserCases, liveBrowserPolicy, liveBrowserRubric } from "./live-browser-cases.mjs";

// Launch with Electron. Each output directory is immutable and gets its own browser profile.
const root = fileURLToPath(new URL("../", import.meta.url));
const output = resolve(process.env.BENCH_OUT || "browser-benchmark-results");
const seed = Number(process.env.BENCH_SEED || 1);
const thinking = process.env.BENCH_THINKING || "minimal";
const useHarness = process.env.BENCH_BACKEND === "harness";
const useJev = false;
const useCua = false;
await mkdir(output, { recursive: true });
app.setName("Orbit");
app.setPath("userData", join(output, "profile"));

app.whenReady().then(async () => {
  let browser, scriptRunner, fixture, cuaService, harness;
  try {
    if (!Number.isSafeInteger(seed) || seed < 1)
      throw new Error("BENCH_SEED must be a positive integer.");
    await mkdir(output, { recursive: true });
    const manifestPath = join(output, "manifest.json");
    const config = JSON.parse(
      await readFile(
        join(homedir(), "Library/Application Support/Orbit/orbit-state.json"),
        "utf8",
      ),
    );
    const providerId = process.env.BENCH_PROVIDER || config.ai.provider;
    const model = process.env.BENCH_MODEL || config.ai.model;
    const decrypt = (value) => {
      try {
        return safeStorage.decryptString(Buffer.from(value, "base64"));
      } catch {
        return null;
      }
    };
    const host = await createPiHost({
      userDataPath: join(output, "runtime"),
      getProviderId: () => providerId,
      getModel: () => model,
      readSecret: async (id) =>
        decrypt(config.ai?.[id]?.credential) ||
        decrypt(config.ai?.[id + "ApiKey"]) ||
        (await readDarwinKeychain("com.orbit." + id + "-api-key")),
      allowModelNetwork: false,
    });
    const sources = [
      ".outpost/skills/outpost-browser/SKILL.md",
      ".outpost/skills/outpost-browser-harness/SKILL.md",
      "electron/computers/browser-harness-runtime.mjs",
      "electron/computers/browser-harness-bridge.mjs",
      "scripts/benchmark-live-browser.mjs",
      "scripts/live-browser-cases.mjs",
      "electron/ai/outpost-harness.mjs",
      "electron/ai/pi-session.mjs",
      "electron/ai/pi-tools.mjs",
      "electron/ai/pi-providers.mjs",
      "electron/computers/browser-cdp.mjs",
      "electron/computers/browser-script-api.mjs",
      "electron/computers/browser-script.mjs",
      "electron/computers/browser-script-runner.mjs",
      "electron/computers/browser-tools.mjs",
      "electron/computers/browser-snapshot.mjs",
      "electron/computers/browser-service.mjs",
      "electron/computers/electron-browser.mjs",
      "electron/computers/cua-service.mjs",
      "electron/computers/jev-browser.mjs",
      "package.json",
      "package-lock.json",
    ];
    const hashes = Object.fromEntries(
      await Promise.all(
        sources.map(async (path) => [
          path,
          createHash("sha256")
            .update(await readFile(join(root, path)))
            .digest("hex"),
        ]),
      ),
    );
    await writeFile(
      manifestPath,
      JSON.stringify(
        {
          startedAt: new Date().toISOString(),
          suite: liveBrowserCases,
          policy: liveBrowserPolicy,
          rubric: liveBrowserRubric,
          seed,
          providerId,
          model,
          thinking,
          useJev,
          useCua,
          backend: useHarness ? "browser-harness-0.1.13" : "legacy",
          hashes,
          timing:
            liveBrowserRubric.timing,
          jevRole:
            "Disabled. Live research does not rely on Jev.",
        },
        null,
        2,
      ),
      { flag: "wx" },
    );
    for (const path of sources) {
      const destination = join(output, "source", path);
      await mkdir(resolve(destination, ".."), { recursive: true });
      await writeFile(destination, await readFile(join(root, path)), {
        flag: "wx",
      });
    }

    browser = createElectronBrowser({
      enabled: () => true,
      mainWindow: () => null,
      // Benchmarks have no Outpost window, so agent tabs use the separate browser window.
      agentWindowFallback: true,
    });
    scriptRunner = createBrowserScriptRunner(browser.service);
    if(useHarness) harness = createBrowserHarnessRuntime({browser,userDataPath:join(output,"harness")});
    let cuaRuntime;
    if (useCua) {
      cuaService = createCuaService({
        binaryPath: join(root, "build/cua/darwin-arm64/cua-driver"),
        enabled: () => true,
        paused: () => false,
        browserProfile: { mode: "isolated_new" },
      });
      if (!(await cuaService.status()).ready)
        throw new Error("Cua is not ready.");
      cuaRuntime = compactCuaRuntime(await cuaService.runtime());
    }
    const readJevKey = () =>
      execFileSync(
        "/usr/bin/security",
        [
          "find-generic-password",
          "-s",
          "orbit-jev-benchmark",
          "-a",
          "typesafe",
          "-w",
        ],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
      ).trim();
    const results = [];
    for (const task of liveBrowserCases.filter(
      (task) => !process.env.BENCH_TASK || task.id === process.env.BENCH_TASK,
    )) {
      for (const tab of browser.service.list().tabs)
        await browser.service.execute("close", { tabId: tab.id });
      await session
        .fromPartition("persist:orbit-code-browser")
        .clearStorageData();
      const page = createBrowserToolRuntime(browser.service, {
        scope: task.id,
        scriptRunner,
      });
      page.tools = page.tools.filter((tool) =>
        [
          "browser_guide",
          "browser_tabs",
          "browser_open",
          "browser_inspect",
          "browser_execute",
        ].includes(tool.name),
      );
      const runtime = useHarness ? harness : cuaRuntime
        ? {
            tools: [...page.tools, ...cuaRuntime.tools],
            executeTool: (name, args, options) =>
              (name.startsWith("cua_") ? cuaRuntime : page).executeTool(
                name,
                args,
                options,
              ),
          }
        : page;
      const prompt = `${liveBrowserPolicy}\n\n${task.prompt}`;
      const controller = new AbortController();
      const trace = [];
      const started = Date.now();
      let firstTool,
        lastTool,
        calls = 0,
        timedOut = false,
        result,
        error,
        completionReview;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, liveBrowserRubric.secondsPerCase * 1000);
      const tracked = {
        tools: runtime.tools,
        executeTool: async (name, args, options) => {
          if (++calls > liveBrowserRubric.maxCallsPerCase) {
            controller.abort();
            throw new Error("Live benchmark tool call limit");
          }
          const at = Date.now();
          firstTool ??= at;
          let response, failure;
          try {
            response = await runtime.executeTool(name, args, options);
            return { ...response, text: (response.text || "") + "\n" + JSON.stringify({elapsedSeconds: Math.round((Date.now()-started)/1000), remainingSeconds: Math.max(0, Math.floor(liveBrowserRubric.secondsPerCase-(Date.now()-started)/1000))}) };
          } catch (exception) {
            failure = exception.message;
            throw exception;
          } finally {
            lastTool = Date.now();
            trace.push({
              name,
              args,
              startedOffsetMs: at - started,
              ms: lastTool - at,
              text: response?.text,
              error: failure,
            });
            await writeFile(
              join(output, "current-trace.json"),
              JSON.stringify(trace, null, 2),
            );
          }
        },
      };
      const audited = useJev
        ? createJevCompletionRuntime({
            runtime: tracked,
            goal: prompt,
            verify: createJevCompletionVerifier({ readApiKey: readJevKey }),
          })
        : tracked;
      console.log(`START ${task.id}, seed ${seed}, ${providerId}/${model}`);
      try {
        result = await runPiAgent({
          request: {
            providerId,
            browserBackend: useHarness ? "harness" : "legacy",
            model,
            prompt,
            reasoningEffort: thinking,
            teamworkEnabled: false,
            permissionMode: "full",
          },
          workingDirectory: output,
          userDataPath: join(output, "runtime"),
          modelRuntime: host.modelRuntime,
          browserRuntime: audited,
          includeBuiltins: false,
          persistSession: false,
          signal: controller.signal,
        });
        if (useJev)
          completionReview = await audited.verifyCompletion({
            agentReport: result.finalResponse,
            signal: controller.signal,
          });
      } catch (exception) {
        error = exception.message;
      } finally {
        clearTimeout(timer);
      }

      const entry = {
        task: task.id,
        prompt,
        startedAt: new Date(started).toISOString(),
        endedAt: new Date().toISOString(),
        seed,
        provider: providerId,
        model,
        thinking,
        seconds: (Date.now() - started) / 1000,
        browserSeconds:
          firstTool === undefined
            ? null
            : (lastTool - firstTool + (completionReview?.ms || 0)) / 1000,
        calls,
        timedOut,
        error,
        answer: result?.finalResponse || "",
        grade: { status: "pending-independent-review", checks: task.checks },
        completionReview,
        trace,
      };
      results.push(entry);
      await writeFile(
        join(output, "results.json"),
        JSON.stringify(results, null, 2),
      );
      console.log(
        JSON.stringify({
          task: entry.task,
          pass: entry.grade.pass,
          seconds: entry.seconds,
          browserSeconds: entry.browserSeconds,
          calls,
          error,
        }),
      );
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    await harness?.dispose();
    scriptRunner?.dispose();
    await browser?.dispose();
    await fixture?.close();
    await cuaService?.dispose();
    app.exit(process.exitCode || 0);
  }
});
