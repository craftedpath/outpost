import assert from "node:assert/strict";
import test from "node:test";
import { createBrowserService } from "../electron/computers/browser-service.mjs";
import { createBrowserToolRuntime, proofMarkdown } from "../electron/computers/browser-tools.mjs";
import { proofSource } from "../src/markdownProof.js";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browserUrl } from "../electron/computers/browser-cdp.mjs";
import { requestsUserChrome } from "../electron/computers/browser-policy.mjs";
import { createInputLock } from "../electron/computers/browser-pointer.mjs";
import { readFile } from "node:fs/promises";

test('script-enabled runs expose one page action API and preserve simple clients', () => {
  const simple = createBrowserToolRuntime({});
  assert.ok(simple.tools.some(tool => tool.name === 'browser_act'));
  const scripted = createBrowserToolRuntime({}, {scriptRunner:{}});
  assert.deepEqual(scripted.tools.map(tool => tool.name), ['browser_guide','browser_tabs','browser_open','browser_group','browser_inspect','browser_capture_proof','browser_record_proof','browser_execute']);
});
function fakeTab() {
  let url = "https://example.test/",
    revision = 0;
  const actions = [];
  return {
    actions,
    metadata: () => ({ url }),
    inspect: async () => ({ url, observationId: `o${revision}`, snapshot: "button" }),
    invalidate() {},
    setGuard() {},
    focus: async () => {},
    close: async () => {},
    async act(action) {
      actions.push(action);
      if (["navigate", "click"].includes(action.kind)) url = "https://example.test/next";
      revision++;
    },
  };
}
test("persistent tabs survive runtime instances and register once", async () => {
  const tab = fakeTab();
  const service = createBrowserService({
    createTab: async () => {
      service.register(tab);
      return tab;
    },
  });
  const opened = await service.execute("open", { url: "https://example.test" });
  assert.equal(service.list().tabs.length, 1);
  assert.match(
    (await createBrowserToolRuntime(service).executeTool("browser_tabs", {})).text,
    new RegExp(opened.tabId),
  );
  assert.match(
    (await createBrowserToolRuntime(service).executeTool("browser_inspect", { tabId: opened.tabId })).text,
    /o0/,
  );
});
test("reopening a page resumes only this thread's agent tab, even in a shared pane", async () => {
  const service = createBrowserService({ createTab: async () => fakeTab() });
  const runtime = (turn, sandbox = "chat") => createBrowserToolRuntime(service, { scope: "folder", sandbox, turn });
  const url = "https://example.test";
  const open = async (tools, args) => (await tools.executeTool("browser_open", { url, ...args })).observation.tabId;
  const mine = await service.execute("open", { url }, { user: true });
  const first = runtime("one");
  const [id, duplicate] = await Promise.all([open(first), open(first)]);
  assert.notEqual(id, mine.tabId);
  assert.equal(duplicate, id);
  await first.executeTool("browser_keep_open", { tabId: id });
  await service.endTurn("one");
  const next = runtime("two");
  assert.equal(await open(next, { url: url + "/" }), id);
  assert.deepEqual(service.agentTabs(), { [id]: "two" });
  const other = await open(runtime("other", "another-chat"), { sandbox: "chat" });
  assert.notEqual(other, id);
  const listed = (await next.executeTool("browser_tabs", {})).observation.tabs;
  assert.deepEqual(listed.filter((tab) => tab.currentThread).map((tab) => tab.id), [id]);
  assert.notEqual(await open(next, { newTab: true }), id);
  assert.equal(service.list().tabs.length, 4);
});

test("reuse follows the live URL, respects active runs and forgets closed tabs", async () => {
  const service = createBrowserService({ createTab: async () => fakeTab() });
  const open = (turn, url) => service.execute("open", { turn, url }, { sandbox: "chat" });
  const url = "https://example.test/";
  const first = await open("one", url);
  assert.notEqual((await open("two", url)).tabId, first.tabId);
  await service.execute("act", { turn: "one", tabId: first.tabId, kind: "click" });
  await service.endTurn("one", { waiting: true });
  const moved = await open("three", url + "next");
  assert.equal(moved.tabId, first.tabId);
  assert.equal(moved.observationId, "o1");
  await service.execute("close", { tabId: moved.tabId }, { user: true });
  assert.notEqual((await open("three", url + "next")).tabId, first.tabId);
});

test("batches refresh observations and stop when a click navigates", async () => {
  const tab = fakeTab(),
    service = createBrowserService(),
    tabId = service.register(tab);
  const result = await service.execute("batch", {
    tabId,
    observationId: "o0",
    actions: [
      { kind: "fill", target: { role: "textbox", name: "Email" }, text: "hello" },
      { kind: "click", target: { role: "button", name: "Next" } },
      { kind: "fill", target: { role: "textbox" }, text: "must not run" },
    ],
  });
  assert.equal(result.completed, 2);
  assert.equal(result.remaining, 1);
  assert.equal(tab.actions[1].observationId, "o1");
});
test("pause, disabled setting, and cancellation prevent agent writes", async () => {
  let enabled = true;
  const service = createBrowserService({ enabled: () => enabled }),
    tab = fakeTab(),
    tabId = service.register(tab);
  service.pause();
  await assert.rejects(service.execute("act", { tabId, kind: "click" }), /paused/);
  await service.execute("act", { tabId, kind: "navigate", url: "https://example.test" }, { user: true });
  assert.equal(service.list().paused, true);
  service.resume();
  enabled = false;
  await assert.rejects(service.execute("tabs"), /Settings/);
  enabled = true;
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(service.execute("act", { tabId }, { signal: controller.signal }), /abort/i);
  assert.equal(tab.actions.length, 1);
});
test("failed actions return completion counts and are never replayed", async () => {
  const tab = fakeTab();
  let attempts = 0;
  tab.act = async () => {
    attempts++;
    throw new Error("Submission status unknown");
  };
  const service = createBrowserService(),
    tabId = service.register(tab);
  const result = await service.execute("act", { tabId, kind: "click", observationId: "o0" });
  assert.equal(attempts, 1);
  assert.equal(result.completed, 0);
  assert.match(result.error, /unknown/);
  assert.equal(result.observationId, "o0");
});
test("a busy tab rejects a second operation on the same tab", async () => {
  const tab = fakeTab();
  let finish;
  tab.inspect = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  const service = createBrowserService(),
    tabId = service.register(tab),
    first = service.execute("inspect", { tabId });
  assert.equal(service.list().busy, true);
  await assert.rejects(service.execute("act", { tabId, kind: "reload" }), /Another operation is running in this tab/);
  finish({});
  await first;
  assert.equal(service.list().busy, false);
});
test("operations on different tabs run at the same time", async () => {
  const slow = fakeTab(),
    fast = fakeTab();
  let finishSlow;
  slow.inspect = () => new Promise((resolve) => { finishSlow = resolve; });
  const service = createBrowserService({ createTab: async () => fakeTab() }),
    slowId = service.register(slow),
    fastId = service.register(fast),
    pending = service.execute("inspect", { tabId: slowId });
  const done = await service.execute("act", { tabId: fastId, kind: "reload", observationId: "o0" });
  assert.equal(done.completed, 1);
  assert.ok((await service.execute("open", { url: "https://example.test/third" })).tabId);
  finishSlow({ observationId: "slow" });
  assert.equal((await pending).observationId, "slow");
});
test("finishing one tab's operation leaves another tab's guard in place", async () => {
  const guards = new Map();
  const tracked = (name) => ({ ...fakeTab(), setGuard: (guard) => guards.set(name, guard) });
  const first = tracked("first"),
    second = tracked("second");
  let finish;
  first.act = () => new Promise((resolve) => { finish = resolve; });
  const service = createBrowserService(),
    firstId = service.register(first),
    secondId = service.register(second),
    pending = service.execute("act", { tabId: firstId, kind: "reload", observationId: "o0" });
  await service.execute("act", { tabId: secondId, kind: "reload", observationId: "o0" });
  assert.equal(guards.get("second"), null);
  assert.equal(typeof guards.get("first"), "function");
  finish();
  await pending;
  assert.equal(guards.get("first"), null);
});
test("tabs in one window take turns borrowing input focus", async () => {
  const lock = createInputLock();
  const order = [];
  const borrow = async (name, steps) => {
    const release = await lock.acquire();
    for (const step of steps) {
      order.push(`${name}:${step}`);
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    release();
    release();
  };
  await Promise.all([borrow("a", ["focus", "press", "restore"]), borrow("b", ["focus", "key", "restore"]), borrow("c", ["focus", "key", "restore"])]);
  assert.deepEqual(order, ["a:focus", "a:press", "a:restore", "b:focus", "b:key", "b:restore", "c:focus", "c:key", "c:restore"]);
});
test("an external harness command takes the whole browser", async () => {
  const tab = fakeTab();
  let finish;
  tab.inspect = () => new Promise((resolve) => { finish = resolve; });
  const service = createBrowserService(),
    tabId = service.register(tab),
    pending = service.execute("inspect", { tabId });
  await assert.rejects(service.runExternal(async () => {}), /Another browser operation/);
  finish({});
  await pending;
  let release;
  const external = service.runExternal(() => new Promise((resolve) => { release = resolve; }));
  await assert.rejects(service.execute("inspect", { tabId }), /Another browser operation/);
  release();
  await external;
});
test("browser navigation refuses privileged protocols", () => {
  for (const url of ["file:///etc/passwd", "javascript:alert(1)", "chrome://settings", "data:text/html,test"])
    assert.throws(() => browserUrl(url));
  assert.equal(browserUrl("about:blank"), "about:blank");
});

test('external browser commands lose authorization after pause, abort, or operation completion', async () => {
  const service = createBrowserService({createTab:async()=>fakeTab()});
  assert.throws(()=>service.checkExternalAccess(), /No active/);
  const controller = new AbortController();
  await service.runExternal(async()=> {
    service.checkExternalAccess();
    controller.abort();
    assert.throws(()=>service.checkExternalAccess(), /abort/i);
  }, {signal:controller.signal});
  assert.throws(()=>service.checkExternalAccess(), /No active/);
  await service.runExternal(async()=> {
    service.pause();
    assert.throws(()=>service.checkExternalAccess(), /paused/);
  });
  service.resume();
  assert.throws(()=>service.checkExternalAccess(), /No active/);
});

test("the user's Chrome is only for runs that ask for it", async () => {
  assert.equal(requestsUserChrome("Find flights to Denver"), false);
  assert.equal(requestsUserChrome("check the pricing page in the browser"), false);
  assert.equal(requestsUserChrome("Use Chrome to check my inbox"), true);
  assert.equal(requestsUserChrome("open it in google chrome"), true);
  assert.equal(requestsUserChrome("do it in my browser where I'm signed in"), true);
  assert.equal(requestsUserChrome("Chromebook deals"), false);
  assert.equal(requestsUserChrome("open this in an external browser"), true);
  assert.equal(requestsUserChrome("check the tab I already have open"), true);
  assert.equal(requestsUserChrome("summarize my open tabs"), true);
  assert.equal(requestsUserChrome("open a new tab and search"), false);

  const service = createBrowserService();
  const chromeTab = { ...fakeTab(), metadata: () => ({ url: "https://mail.test/", source: "chrome" }) };
  const outpostTab = { ...fakeTab(), metadata: () => ({ url: "https://example.test/", source: "outpost-inline" }) };
  const chromeId = service.register(chromeTab, "chrome-7");
  service.register(outpostTab);
  const tools = createBrowserToolRuntime(service);
  const listed = JSON.parse((await tools.executeTool("browser_tabs", {})).text);
  assert.deepEqual(listed.tabs.map((tab) => tab.source), ["outpost-inline"]);
  const refused = JSON.parse((await tools.executeTool("browser_inspect", { tabId: chromeId }).catch((error) => ({ text: JSON.stringify({ error: error.message }) }))).text);
  assert.match(refused.error, /user's Chrome tab/);
  assert.match(JSON.parse((await tools.executeTool("browser_inspect", { tabId: chromeId, userChrome: true }).catch((error) => ({ text: JSON.stringify({ error: error.message }) }))).text).error, /user's Chrome tab/, "the model cannot grant itself Chrome");
  const chromeTools = createBrowserToolRuntime(service, { userChrome: true });
  assert.deepEqual(JSON.parse((await chromeTools.executeTool("browser_tabs", {})).text).tabs.map((tab) => tab.source), ["chrome", "outpost-inline"]);
  const allowed = JSON.parse((await chromeTools.executeTool("browser_inspect", { tabId: chromeId })).text);
  assert.equal(allowed.tabId, chromeId);
  assert.equal(allowed.error, undefined);
  assert.equal(service.list().tabs.length, 2, "the Outpost UI still lists shared Chrome tabs");

  const [runner, main] = await Promise.all([
    readFile(new URL("../electron/computers/browser-script-runner.mjs", import.meta.url), "utf8"),
    readFile(new URL("../electron/main.mjs", import.meta.url), "utf8"),
  ]);
  assert.match(runner, /\{ \.\.\.request\.input, scope: run\.scope, userChrome: run\.userChrome, turn: run\.turn \}/, "scripts cannot grant themselves Chrome or another turn's tabs");
  assert.match(main, /return userChrome === true \? combineBrowserRuntimes\(runtime, compactCuaRuntime/, "Cua attaches only on a Chrome request");
});

test("preview selection requires the same chat, a verified URL and an exact link in the finished reply", async () => {
  const shown = [];
  const service = createBrowserService({
    createTab: async ({ url }) => ({
      ...fakeTab(), metadata: () => ({ url, source: "outpost-inline" }),
      canAutoClose: async () => true, focus: () => assert.fail("do not focus the window"),
    }),
    onPreview: (id, sandbox) => shown.push([id, sandbox]),
  });
  const url = "http://localhost:5184/__qa/tiles";
  const open = (turn, sandbox = "tiles") => service.execute("open", { url, turn, scope: "folder" }, { sandbox });
  await open("unverified");
  await service.endTurn("unverified", { reply: url });
  service.verifyPreview("prefix", "tiles", url);
  await open("prefix");
  await service.endTurn("prefix", { reply: url + "?another" });
  service.verifyPreview("other", "tiles", url);
  await open("other", "elsewhere");
  await service.endTurn("other", { reply: url });
  assert.deepEqual(shown, []);
  assert.deepEqual(service.list().tabs, []);
  service.verifyPreview("one", "tiles", url);
  const { tabId } = await open("one");
  await service.endTurn("one", { reply: url });
  assert.deepEqual(shown, [[tabId, "tiles"]]);
  service.verifyPreview("parallel", "elsewhere", url);
  assert.notEqual((await open("parallel", "elsewhere")).tabId, tabId);
  await service.endTurn("parallel");
  service.verifyPreview("copy", "tiles", url);
  const copy = await service.execute("open", { url, turn: "copy", newTab: true }, { sandbox: "tiles" });
  assert.notEqual(copy.tabId, tabId);
  await service.endTurn("copy");
  assert.deepEqual(service.list().tabs.map(tab => tab.id), [tabId]);
});

test("cleanup closes only new pages from the ending turn", async () => {
  const closed = [];
  const service = createBrowserService({
    createTab: async ({ url }) => {
      const tab = fakeTab();
      tab.close = async () => closed.push(url);
      return tab;
    },
  });
  const open = (name, turn, scope = "pane-a") => service.execute("open", { url: `https://example.test/${name}`, turn, scope });
  for (let index = 0; index < 8; index++) await open(`page-${index}`, "run-1");
  const userTab = await service.execute("open", { url: "https://example.test/mine", scope: "pane-a" }, { user: true });
  const listed = service.list().tabs;
  assert.equal(listed.filter((tab) => tab.openedByAgent).length, 8);
  assert.equal(listed.find((tab) => tab.id === userTab.tabId).openedByAgent, undefined);
  await assert.rejects(service.execute("mark", { tabId: userTab.tabId, status: "deliverable", turn: "run-1" }), /Unknown browser operation/, "there is no deliverable mark");

  const other = await open("next", "run-2");
  await service.endTurn("run-1");
  assert.equal(closed.length, 8);
  assert.deepEqual(service.list().tabs.map(t => t.id), [userTab.tabId, other.tabId]);
  await service.endTurn("run-2");
  assert.equal(closed.length, 9);
  assert.deepEqual(service.list().tabs.map(t => t.id), [userTab.tabId]);
});

test("cleanup respects handoff, user activity, drafts, errors, and other runs", async () => {
  const service = createBrowserService({ createTab: async ({ url }) => ({
    ...fakeTab(),
    canAutoClose: async () => {
      if (url.endsWith("/error")) throw new Error("unavailable");
      return !url.endsWith("/draft");
    },
    close: async () => { if (url.endsWith("/failed")) throw new Error("close failed"); },
  }) });
  const open = async name => (await service.execute("open", {
    url: "https://example.test/" + name, turn: "a", newTab: true,
  }, { sandbox: "chat" })).tabId;
  const temporary = await open("temporary");
  const kept = await open("kept");
  await assert.rejects(service.execute("keep_open", { tabId: kept, turn: "a" }, { sandbox: "elsewhere" }));
  await service.execute("keep_open", { tabId: kept, turn: "a" }, { sandbox: "chat" });
  const user = await open("user");
  await service.execute("focus", { tabId: user }, { user: true });
  const other = await open("shared");
  await service.execute("inspect", { tabId: other, turn: "b" });
  const expected = [kept, user, other, await open("draft"), await open("error"), await open("failed"), await open("login")];
  await service.endTurn("a", { waiting: true });
  await service.endTurn("b");
  assert.deepEqual(service.list().tabs.map(t => t.id), expected);
  assert.equal(service.groupFor(temporary), undefined);
  assert.deepEqual(service.agentTabs(), {});
  const paused = await open("paused");
  service.pause();
  service.resume();
  await service.endTurn("a");
  assert.ok(service.list().tabs.some(t => t.id === paused));
});

test("late child tabs respect both cleanup and a pause during load", async () => {
  let finish;
  const service = createBrowserService({ createTab: async ({ url }) =>
    url.endsWith("/child") ? new Promise(resolve => { finish = resolve; }) : fakeTab() });
  const parent = await service.execute("open", { url: "https://example.test/", turn: "one" });
  const child = service.openChild(parent.tabId, { url: "https://example.test/child" });
  await service.endTurn("one");
  finish(fakeTab());
  await child;
  assert.deepEqual(service.list().tabs, []);
  assert.deepEqual(service.agentTabs(), {});
  const next = await service.execute("open", { url: "https://example.test/", turn: "two" });
  const pending = service.openChild(next.tabId, { url: "https://example.test/child" });
  service.pause();
  service.resume();
  await service.endTurn("two");
  finish(fakeTab());
  await pending;
  assert.equal(service.list().tabs.length, 2);
  assert.deepEqual(service.agentTabs(), {});
});

test("indexed actions can skip the follow-up read and log reads reach the tab", async () => {
  const tab = fakeTab();
  let reads = 0;
  const inspect = tab.inspect;
  tab.inspect = async (options) => {
    reads++;
    assert.equal(options.baseline, undefined, "follow-up reads do not move the agent's diff baseline");
    return inspect(options);
  };
  tab.logs = async (options) => ({ entries: [{ level: "error", text: "boom" }], cursor: 1, received: options.afterSequence });
  const service = createBrowserService();
  const tabId = service.register(tab);
  const quiet = await service.execute("act", { tabId, kind: "click", target: { ref: "e1" }, observe: false });
  assert.equal(quiet.completed, 1);
  assert.equal(quiet.snapshot, undefined);
  assert.equal(reads, 0);
  const observed = await service.execute("act", { tabId, kind: "click", target: { ref: "e1" } });
  assert.equal(observed.snapshot, "button");
  assert.equal(reads, 1);
  const logs = await service.execute("logs", { tabId, afterSequence: 4 });
  assert.equal(logs.entries[0].text, "boom");
  assert.equal(logs.received, 4);
});

test("the service reports which run is using each tab until that run ends", async () => {
  const reports = [];
  const service = createBrowserService({ createTab: async () => fakeTab(), onAgentUse: (tabs) => reports.push(tabs) });
  const userTab = await service.execute("open", { url: "https://example.test/mine" }, { user: true });
  await service.execute("inspect", { tabId: userTab.tabId }, { user: true });
  assert.deepEqual(reports, [], "the user's own browsing never shows the agent indicator");

  const opened = await service.execute("open", { url: "https://example.test/", turn: "run-1" });
  await service.execute("act", { tabId: userTab.tabId, kind: "click", target: { ref: "e1" }, observe: false, turn: "run-1" });
  await service.execute("inspect", { tabId: opened.tabId, turn: "run-1" });
  assert.deepEqual(service.agentTabs(), { [opened.tabId]: "run-1", [userTab.tabId]: "run-1" }, "agent reads and actions claim a tab, even one the user opened");
  assert.equal(reports.length, 3, "each claim and each move between tabs reports once");
  assert.deepEqual(service.agentCurrentTabs(), [opened.tabId], "the run is working in the tab it touched last; the other is only held");
  await service.execute("inspect", { tabId: opened.tabId, turn: "run-1" });
  assert.equal(reports.length, 3, "repeat operations in the same tab do not re-report");
  await service.execute("inspect", { tabId: userTab.tabId, turn: "run-1" });
  assert.deepEqual(service.agentCurrentTabs(), [userTab.tabId], "moving to another tab makes it current");

  await service.endTurn("run-2");
  assert.equal(Object.keys(service.agentTabs()).length, 2, "another run ending leaves this run's tabs alone");
  await service.endTurn("run-1", { takeover: true });
  assert.deepEqual(service.agentTabs(), {}, "the indicator clears when the run ends");
  assert.deepEqual(service.agentCurrentTabs(), [], "and no tab is current");
  assert.deepEqual(reports.at(-1), {});

  await service.execute("inspect", { tabId: opened.tabId, turn: "run-3" });
  service.pause();
  assert.deepEqual(service.agentTabs(), {}, "pausing hands the page back at once");
  service.resume();

  await service.execute("inspect", { tabId: opened.tabId, turn: "run-4" });
  service.remove(opened.tabId);
  assert.deepEqual(service.agentTabs(), {}, "a closed tab drops out");
});

test("mobile view switches the tab, then returns a fresh read", async () => {
  const tab = fakeTab();
  const requests = [];
  tab.setMobile = async (on) => { requests.push(on); };
  const service = createBrowserService({ createTab: async () => tab });
  const opened = await service.execute("open", { url: "https://example.test" });
  const on = await service.execute("mobile", { tabId: opened.tabId, mobile: true });
  assert.equal(on.mobile, true);
  assert.equal(on.observationId, "o0");
  const off = await service.execute("mobile", { tabId: opened.tabId, mobile: false });
  assert.equal(off.mobile, false);
  assert.deepEqual(requests, [true, false]);
});

test("browser_capture_proof crops a page element, saves to media, and returns caption + source markdown", async () => {
  const media = mkdtempSync(join(tmpdir(), "orbit-proof-unit-"));
  try {
    const asked = [];
    const tab = fakeTab();
    tab.captureProof = async (target) => {
      asked.push(target);
      return {
        mimeType: "image/jpeg",
        data: "cHJvb2Y=",
        width: 640,
        height: 220,
        url: "https://www.amazon.com/dp/B0HGHB3V16?th=1",
        title: "Amazon.com: Switch 2",
        match: "$499.00 in stock",
        clipped: false,
      };
    };
    const service = createBrowserService({ createTab: async () => tab });
    const opened = await service.execute("open", { url: "https://www.amazon.com/dp/B0HGHB3V16?th=1", turn: "proof" });
    const runtime = createBrowserToolRuntime(service, { mediaDirectory: () => media, scriptRunner: {} });

    const result = await runtime.executeTool("browser_capture_proof", {
      tabId: opened.tabId,
      text: "$499.00",
      caption: "Amazon lists the bundle in stock at $499.00.",
    });
    assert.deepEqual(asked, [{ text: "$499.00" }]);
    assert.equal(result.imageDataUrl, "data:image/jpeg;base64,cHJvb2Y=", "the agent sees the crop to check it");
    const value = JSON.parse(result.text);
    assert.equal(value.matched_text, "$499.00 in stock");
    assert.equal(value.clipped, undefined);
    assert.deepEqual(readFileSync(value.path), Buffer.from("cHJvb2Y=", "base64"));
    assert.ok(value.path.startsWith(media), "kept with the chat images");
    const line = value.markdown.match(/^!\[([^\]]*)\]\(<([^>]+)> "([^"]+)"\)$/);
    assert.ok(line, value.markdown);
    assert.equal(line[1], "Amazon lists the bundle in stock at $499.00.");
    assert.equal(line[2], value.path);
    const source = proofSource(line[3]);
    assert.equal(source.capturedAt, value.captured_at, "the chat reads the time and page back from the reply line");
    assert.equal(source.url, "https://www.amazon.com/dp/B0HGHB3V16?th=1");
    assert.equal(result.activity.label, "Captured proof");
    assert.equal(result.activity.screenshot, true);
    assert.equal(result.activity.detail, "Amazon lists the bundle in stock at $499.00.");

    await runtime.executeTool("browser_capture_proof", { tabId: opened.tabId, selector: "#apex_desktop", text: "ignored", caption: "Price box" });
    assert.deepEqual(asked[1], { selector: "#apex_desktop" }, "a selector wins over text");
    await assert.rejects(runtime.executeTool("browser_capture_proof", { tabId: opened.tabId, text: "$499.00", caption: "  " }), /caption/);
    await assert.rejects(runtime.executeTool("browser_capture_proof", { tabId: opened.tabId, caption: "Price" }), /text visible/);

    await service.endTurn("proof");
    assert.deepEqual(service.list().tabs, []);
    assert.deepEqual(readFileSync(value.path), Buffer.from("cHJvb2Y=", "base64"), "cleanup leaves the conversation proof intact");
    const guide = (await runtime.executeTool("browser_guide", {})).text;
    assert.match(guide, /## Showing proof/);
    assert.match(guide, /browser_capture_proof/);
    assert.match(guide, /secondhand/);
    assert.match(guide, /not capture proof for background facts/);
  } finally {
    rmSync(media, { recursive: true, force: true });
  }
});

test("proofMarkdown escapes captions and page URLs safely", () => {
  const line = proofMarkdown({
    path: "/Users/me/Application Support/m/a.jpg",
    caption: "The *bundle* is [$499.00]",
    url: "https://a.example/x?q=a b\"c)",
    capturedAt: "2026-11-24T19:14:00.000Z",
  });
  const match = line.match(/^!\[([^\]]*)\]\(<([^>]+)> "([^"]+)"\)$/);
  assert.ok(match, line);
  assert.equal(match[1], "The bundle is $499.00");
  assert.doesNotMatch(proofSource(match[3]).url, /[\s"()]/);
  assert.equal(
    proofMarkdown({ path: "/m/a.jpg", caption: "", url: "about:blank", capturedAt: "2026-11-24T19:14:00.000Z" }),
    '![Proof](</m/a.jpg> "orbit-proof 2026-11-24T19:14:00.000Z")',
  );
});

test("a side panel chat opens new pages as tabs in the user's Chrome", async () => {
  const outpostTabs = [];
  const service = createBrowserService({ createTab: async () => { outpostTabs.push(fakeTab()); return outpostTabs.at(-1); } });
  await assert.rejects(service.execute("open", { url: "https://example.test", userChrome: "prefer", turn: "run-1" }), /can't reach Chrome/);
  const chromeTab = { ...fakeTab(), metadata: () => ({ source: "chrome", url: "https://example.test/" }) };
  const opened = [];
  service.setChromeOpener(async (url) => {
    opened.push(url);
    return service.register(chromeTab, "chrome-42");
  });
  const result = await service.execute("open", { url: "https://example.test", userChrome: "prefer", turn: "run-1" });
  assert.equal(result.tabId, "chrome-42");
  assert.deepEqual(opened, ["https://example.test/"]);
  assert.equal(outpostTabs.length, 0, "Outpost's own browser stays closed");
  assert.equal(service.list().tabs[0].openedByAgent, true);
  await service.execute("open", { url: "https://example.test", userChrome: true });
  assert.equal(outpostTabs.length, 1, "a desktop chat that names Chrome still opens pages in Outpost's browser");
});

test("side panel messages mark their runs to use Chrome", async () => {
  const app = await readFile(new URL("../src/App.jsx", import.meta.url), "utf8");
  assert.match(app, /deviceId === "chrome" \? \{ chromePanel: true \}/);
  assert.match(app, /chromePanel: Boolean\(message\.chromePanel\)/);
  const main = await readFile(new URL("../electron/main.mjs", import.meta.url), "utf8");
  assert.match(main, /request\.chromePanel \? "prefer" : requestsUserChrome\(request\.prompt\)/);
  const harness = await readFile(new URL("../electron/ai/outpost-harness.mjs", import.meta.url), "utf8");
  assert.match(harness, /side panel in their own Chrome, so do every browser task in their Chrome/);
});

test("grouping stays inside one chat, validates all tabs first and leaves pages alone", async () => {
  const changes = [];
  const service = createBrowserService({
    createTab: async () => ({ ...fakeTab(), metadata: () => ({ source: "outpost-inline", url: "https://example.test/" }) }),
    onGroup: (ids, group) => changes.push({ ids, group }),
  });
  const tools = createBrowserToolRuntime(service, { scope: "shared", sandbox: "mine", turn: "run" });
  const url = "https://example.test/";
  const { tabId } = (await tools.executeTool("browser_open", { url, group: "Docs" })).observation;
  const other = await service.execute("open", { url, turn: "other", group: "Docs" }, { sandbox: "theirs" });
  const personal = await service.execute("open", { url }, { user: true });
  assert.notEqual(service.groupFor(tabId).id, service.groupFor(other.tabId).id);
  const group = tabIds => tools.executeTool("browser_group", { tabIds, group: "  Rail   passes " });
  for (const unsafe of [other.tabId, personal.tabId, "missing"]) {
    await assert.rejects(group([tabId, unsafe]), /only Outpost tabs/);
  }
  assert.equal(changes.length, 0);
  await group([tabId, tabId]);
  assert.deepEqual(changes[0].ids, [tabId]);
  assert.equal(changes[0].group.name, "Rail passes");
  assert.equal((await tools.executeTool("browser_open", { url })).observation.tabId, tabId);
  assert.equal((await tools.executeTool("browser_tabs", {})).observation.tabs.find(t => t.id === tabId).group, "Rail passes");
  const key = changes[0].group.id;
  service.editTaskGroup(key, "Tickets");
  assert.equal(service.groupFor(tabId).name, "Tickets");
  const extra = await tools.executeTool("browser_open", { url, newTab: true, group: "Tickets" });
  assert.equal(service.groupFor(extra.observation.tabId).id, key);
  service.editTaskGroup(key, "");
  assert.equal(service.groupFor(tabId), undefined);
  assert.equal(service.groupFor(extra.observation.tabId), undefined);
  await group([tabId]);
  service.remove(tabId);
  assert.equal(service.groupFor(tabId), undefined);
});
