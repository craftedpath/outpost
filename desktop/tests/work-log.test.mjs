import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createLocalSqliteWorkspaceProvider } from "../electron/workspace-providers/local-sqlite.mjs";
import { createWorkspaceProviderRegistry } from "../electron/workspace-providers/registry.mjs";
import { createImageLibrary } from "../electron/workspace/workspace-images.mjs";
import { createWorkLog, unpushedFiles } from "../electron/work-log/work-log.mjs";
import { logDays, logThread } from "../src/workLogEntries.js";
import { normalizeSidebarPages } from "../src/sidebarPageLayout.js";

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), "outpost-log-test-"));
  const provider = createLocalSqliteWorkspaceProvider({ dbPath: join(dir, "workspace.sqlite") });
  const registry = createWorkspaceProviderRegistry({ providers: [provider] });
  t.after(() => {
    provider.close();
    rmSync(dir, { recursive: true, force: true });
  });
  let clock = Date.now();
  const state = { used: 85, calls: 0, reply: { result: "Ready", ask: "Play it?", pictures: [1] } };
  const log = createWorkLog({
    getRegistry: () => registry, getProviderId: () => "openai-codex",
    loadUsage: async () => ({ primary: { usedPercent: state.used } }),
    listModels: async () => [{ id: "gpt-6-luna" }],
    complete: async () => { state.calls++; return JSON.stringify(state.reply); },
    imageDirectory: join(dir, "work-log-images"), now: () => new Date(++clock).toISOString(),
    log: (message, error) => assert.fail(message + error),
  });
  const request = { botId: "owner", botName: "Outpost", browserSandbox: "first", runId: "run1", prompt: "Build", codebases: [{id:"game", name:"Game"}] };
  return { dir, log, state, request, registry };
}

test("a quiet thread waits for quota, keeps its picture, and updates one result until removed", async (t) => {
  const { dir, log, state, request } = setup(t);
  writeFileSync(join(dir, "test.png"), "picture");
  state.reply.project = "Game";
  await log.afterRun({request, workingDirectory: dir, finalResponse: "![result](test.png)"});
  await log.runDue();
  assert.equal(state.calls, 0);
  state.used = 10;
  await log.runDue();
  assert.equal(await log.count(), 1);
  const [entry] = (await log.list()).entries;
  assert.equal(entry.place.name, "Game");
  const library = createImageLibrary({userDataPath:dir});
  assert.equal(readFileSync(library.pathForUrl(entry.images[0].src), "utf8"), "picture");
  assert.equal(library.pathForUrl("orbit-media://image/log/not-a-hash.png"), "");
  assert.deepEqual(await library.list(), []);
  await log.mark({id:entry.id, done:true});
  assert.equal(await log.count(), 0);
  state.reply = {result:null, ask:"Play it?"};
  await log.afterRun({request:{...request, runId:"run2"}, finalResponse:"Explanation"});
  await log.runDue();
  const list = await log.list();
  assert.equal(list.entries.length, 1);
  assert.equal(list.entries[0].result, "Ready");
  assert.equal(list.entries[0].ask, "");
  await log.mark({id:entry.id, done:false});
  assert.equal(await log.count(), 1);
  await log.mark({id:entry.id, removed:true});
  assert.equal((await log.list()).entries.length, 0);
  await log.mark({id:entry.id, removed:false});
  await log.seen();
  assert.ok((await log.list()).seenAt);
});

test("schedule runs are idempotent, skip test runs and bypass the model", async (t) => {
  const { log, request, state } = setup(t);
  request.messages = [{author:"routine", text:"Morning"}];
  for (const unattended of [true,true,false]) await log.afterRun({request:{...request, runId:String(unattended), scheduledRun:{unattended}}});
  state.used = 10;
  await log.runDue();
  assert.equal(state.calls, 0);
  assert.equal((await log.list()).schedules.length, 1);
});

test("an outdated decision cannot replace a newer turn", async (t) => {
  const { log, request, registry } = setup(t);
  await log.afterRun({request});
  const [item] = await registry.workLog("due");
  await log.afterRun({request:{...request, runId:"new"}});
  assert.equal((await registry.workLog("apply",{...item,result:"stale"})).applied,false);
  assert.equal((await log.list()).entries.length,0);
});

test("Needs you finds a secondary result, opens the correct parked chat and preserves custom layouts", () => {
  const base = {place:{id:"game"},at:new Date().toISOString(),conversationId:"game",runId:"r"};
  const data = { entries:[base,{...base,ask:"Try it?"}],icons:{},schedules:[],seenAt:"" };
  assert.equal(logDays(data,true)[0].posts.get("game").entries[0].ask,"Try it?");
  assert.equal(logThread([{id:"game",previousChats:[{id:"old",messages:[{id:"m",runId:"r"}]}]}],base).chatId,"old");
  const previous = normalizeSidebarPages().filter(p=>p.id!=="log");
  assert.equal(normalizeSidebarPages(previous)[1].id,"log");
  assert.deepEqual(normalizeSidebarPages(previous.reverse()).at(-1),{id:"log",shown:false});
});

test("local Git distinguishes tracked and untracked changes from upstream files",async(t)=>{
  const {dir}=setup(t);
  const git=(...args)=>execFileSync("git",args,{cwd:dir});
  git("init","-q","-b","main");
  writeFileSync(join(dir,"a"),"before");
  git("add","a");
  git("-c","user.name=Test","-c","user.email=test@example.org","commit","-qm","base");
  git("branch","upstream");
  git("branch","--set-upstream-to=upstream");
  assert.equal((await unpushedFiles(dir)).has("a"),false);
  writeFileSync(join(dir,"a"),"after");
  writeFileSync(join(dir,"b"),"new");
  const changed=await unpushedFiles(dir);
  assert.ok(changed.has("a") && changed.has("b"));
});
