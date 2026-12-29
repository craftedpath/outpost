import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { _electron as electron } from "playwright";
import electronPath from "electron";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { skipElectron } from "./fixtures/electron-gate.mjs";

const fixture = `
  import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
  import {RoutinesPage} from './RoutinesPage.jsx';
  import {collectDueRoutines,createRoutineFromToolArgs,localScheduleDateTime,markRoutineDispatched,normalizeRoutine,updateRoutine} from './routineSchedule.js';
  import './styles.css';import './motion-tokens.css';import './motion.css';
  const start=new Date('2030-01-01T12:00:00Z');
  const owner={id:'orbit',name:'Outpost'};
  window.runs=0;window.tests=0;window.localInput=localScheduleDateTime;
  function Harness(){
    const [routine,setRoutine]=useState(createRoutineFromToolArgs({name:'One-off report',instruction:'Check the latest report.',when:'daily'},{id:'once-ui',now:start}));
    const [editing,setEditing]=useState(true);const [now,setNow]=useState(start);
    const save=(value)=>{window.stored=JSON.stringify(value);setRoutine(value)};
    window.tick=(timestamp)=>{const date=new Date(timestamp);setNow(date);for(const item of collectDueRoutines([{...owner,routines:[JSON.parse(window.stored)]}],date)){window.runs++;save(markRoutineDispatched(item.routine,item.tick,date))}};
    window.restart=()=>{save(normalizeRoutine(JSON.parse(window.stored)))};
    return <RoutinesPage groups={[{bot:owner,routines:[routine]}]} editing={editing?{bot:owner,routine}:null} now={now}
      onOpenRoutine={()=>setEditing(true)} onCloseRoutine={()=>setEditing(false)}
      onChangeRoutine={(botId,id,changes)=>save(updateRoutine(routine,changes,now))} onTestRunRoutine={()=>{window.tests++}}
      onDeleteRoutine={()=>{}}/>;
  }
  createRoot(document.getElementById('root')).render(<Harness/>);
`;

test("Once picker, paused/completed states, test run and rescheduling work in native Electron", { skip: skipElectron, timeout: 60000 }, async () => {
  const bundle = await build({
    stdin: { contents: fixture, resolveDir: new URL("../src/", import.meta.url).pathname, loader: "jsx" },
    bundle: true, write: false, outdir: "out", platform: "browser", format: "iife", jsx: "automatic",
    resolveExtensions: [".js", ".jsx", ".json"],
    loader: { ".svg": "dataurl", ".png": "dataurl", ".woff2": "dataurl" },
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const directory = await mkdtemp(join(tmpdir(), "orbit-once-ui-"));
  let app;
  try {
    await writeFile(join(directory, "index.html"), '<html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>One-time schedule</title></head><body><div id="root"></div></body></html>');
    await writeFile(join(directory, "main.cjs"), `const {app,BrowserWindow}=require('electron');app.whenReady().then(()=>new BrowserWindow({width:1100,height:850,show:false}).loadFile(${JSON.stringify(join(directory, "index.html"))}));`);
    app = await electron.launch({ executablePath: electronPath, args: [join(directory, "main.cjs"), `--user-data-dir=${directory}/profile`] });
    const page = await app.firstWindow();
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addStyleTag({ content: bundle.outputFiles.find((file) => file.path.endsWith(".css")).text });
    await page.addScriptTag({ content: bundle.outputFiles.find((file) => file.path.endsWith(".js")).text });
    await page.getByRole("button", { name: "Frequency", exact: true }).click();
    await page.getByRole("option", { name: "Once", exact: true }).click();
    const date = "2030-01-02T14:00:00.000Z";
    const local = await page.evaluate((iso) => window.localInput(iso), date);
    await page.getByRole("button", { name: "Run date", exact: true }).click();
    await page.getByRole("button", { name: String(Number(local.split("T")[0].split("-")[2])), exact: true }).click();
    await page.getByLabel("Run time").fill(local.split("T")[1]);
    await page.waitForFunction((iso) => JSON.parse(window.stored).schedule.runAt === iso, date);
    assert.equal(await page.getByLabel("Run time").inputValue(), local.split("T")[1]);
    assert.equal(await page.locator('input[type="date"],input[type="datetime-local"]').count(), 0, "use Outpost's own calendar");
    assert.equal(await page.getByText(/Times shown in/).count(), 1);
    assert.equal(await page.locator('[aria-label="Cron"]').count(), 0);
    await page.screenshot({ path: "/tmp/orbit-once-desktop.png" });
    await page.setViewportSize({ width: 390, height: 844 });
    const bounds = await page.getByRole("button", { name: "Run date", exact: true }).boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390, JSON.stringify(bounds));
    await page.screenshot({ path: "/tmp/orbit-once-mobile.png" });
    await page.setViewportSize({ width: 1100, height: 850 });
    await page.getByRole("button", { name: "Test run", exact: true }).click();
    assert.equal(await page.evaluate(() => window.tests), 1);
    assert.equal(await page.evaluate(() => JSON.parse(window.stored).completedAt), null);
    await page.getByRole("switch", { name: "Active", exact: true }).click();
    await page.getByText("Paused", { exact: true }).waitFor();
    await page.evaluate((iso) => window.tick(iso), date);
    assert.equal(await page.evaluate(() => window.runs), 0);
    await page.getByRole("switch", { name: "Active", exact: true }).click();
    await page.getByText("Ready to run", { exact: true }).waitFor();
    await page.evaluate((iso) => window.tick(iso), date);
    await page.getByText(/Choose a new future date/).waitFor();
    assert.equal(await page.evaluate(() => window.runs), 1);
    await page.evaluate(() => window.restart());
    await page.evaluate(() => window.tick("2030-01-05T12:00:00Z"));
    assert.equal(await page.evaluate(() => window.runs), 1);
    await page.getByRole("button", { name: "Back to schedules" }).click();
    await page.getByText("Completed", { exact: true }).waitFor();
    assert.equal(await page.getByText("None", { exact: true }).count(), 1);
    await page.locator(".routines-page__routine-open").click();
    const newDate = "2030-01-06T14:00:00.000Z";
    await page.getByRole("button", { name: "Run date", exact: true }).click();
    const newLocal = await page.evaluate((iso) => window.localInput(iso), newDate);
    await page.getByRole("button", { name: String(Number(newLocal.split("T")[0].split("-")[2])), exact: true }).click();
    await page.getByLabel("Run time").fill(newLocal.split("T")[1]);
    await page.getByRole("switch", { name: "Active", exact: true }).waitFor();
    assert.equal(await page.evaluate(() => JSON.parse(window.stored).enabled), true);
    await page.evaluate((iso) => window.tick(iso), newDate);
    await page.getByText(/Choose a new future date/).waitFor();
    assert.equal(await page.evaluate(() => window.runs), 2);
    assert.deepEqual(errors, []);
  } finally {
    await app?.close();
    await rm(directory, { recursive: true, force: true });
  }
});
