import test from "node:test";
import assert from "node:assert/strict";
import { createBrowserScriptApi } from "../electron/computers/browser-script-api.mjs";

test("a resumed script can resolve its own tab in a shared pane", async () => {
  const tabs = [{ id: "other" }, { id: "ours", currentThread: true }];
  const browser = createBrowserScriptApi(async (operation, input) =>
    operation === "tabs" ? { tabs } : { tabId: input.tabId }
  );
  assert.equal((await browser.getTab().inspect()).tabId, "ours");
  tabs.push({ id: "also-ours", currentThread: true });
  await assert.rejects(browser.getTab().inspect(), /explicit tab ID/);
});

test("script locators refresh observations and never replay a failed submission", async () => {
  const calls = [];
  const browser = createBrowserScriptApi(async (operation, input) => {
    calls.push({ operation, input });
    if (operation === "inspect") return { observationId: "fresh" };
    if (input?.kind === "click")
      return { error: "Submission status unknown", completed: 1 };
    return {};
  });
  const tab = browser.getTab("one");
  await tab.getByLabel("Email").fill("test@example.test");
  assert.deepEqual(
    calls.map((c) => c.operation),
    ["act", "inspect", "act"],
  );
  assert.equal(calls[2].input.observationId, "fresh");
  assert.deepEqual(calls[2].input.target, { label: "Email", exact: false }, "labels match like Playwright unless exact is requested");
  await assert.rejects(
    tab.getByRole("button", { name: "Submit" }).click(),
    /Submission status unknown/,
  );
  assert.equal(calls.filter((c) => c.input?.kind === "click").length, 1);
});

test("script wait and checkbox controls express state instead of toggling blindly", async () => {
  const calls = [];
  const browser = createBrowserScriptApi(async (operation, input) => {
    calls.push(input);
    return { observationId: "fresh" };
  });
  const tab = browser.getTab("one");
  await tab.getByRole("dialog").waitFor({ state: "hidden" });
  await tab.getByLabel("Paid").check();
  await tab.getByLabel("Paid").uncheck();
  assert.equal(calls[0].state, "hidden");
  assert.deepEqual(
    calls.filter((c) => c.kind === "check").map((c) => c.checked),
    [true, false],
  );
});

test("implicit tab selection binds once and refuses ambiguity", async () => {
  let tabs = [{ id: "one" }];
  const acted = [];
  const browser = createBrowserScriptApi(async (operation, input) => {
    if (operation === "tabs") return { tabs };
    acted.push(input.tabId);
    return { observationId: "fresh" };
  });
  const tab = browser.getTab();
  await tab.inspect();
  tabs.push({ id: "two" });
  await tab.inspect();
  assert.deepEqual(acted, ["one", "one"]);
  assert.equal(tab.id, "one");
  await assert.rejects(browser.getTab().inspect(), /explicit tab ID/);
});

test("opening a browser returns an immediately usable tab without copying its ID", async () => {
  const calls = [];
  const browser = createBrowserScriptApi(async (operation, input) => {
    calls.push({ operation, input });
    return operation === "open"
      ? { tabId: "new", snapshot: "Form" }
      : { snapshot: "Current form" };
  });
  const tab = await browser.open("https://example.test");
  assert.equal(tab.snapshot, "Form");
  await tab.inspect();
  assert.equal(calls[1].input.tabId, "new");
});

test("visual input requires a viewed screenshot and keeps the selected tab", async () => {
  const calls = [];
  const browser = createBrowserScriptApi(async (operation, input) => {
    calls.push({ operation, input });
    return operation === "inspect" ? {observationId:"image-1",imageDataUrl:"data:image/png;base64,AAAA"} : {};
  });
  const tab = browser.getTab("same-tab");
  await assert.rejects(tab.cua.click({x:20,y:30}), /fresh screenshot/);
  await tab.screenshot();
  await tab.cua.click({x:20,y:30});
  assert.equal(calls[1].input.tabId, "same-tab");
  assert.equal(calls[1].input.observationId, "image-1");
  assert.equal(calls[1].input.observe, false, "coordinate input skips the full page read, so its result stays short");
  await assert.rejects(tab.cua.click({x:20,y:30}), /fresh screenshot/);
});

test("regex and indexed locators survive the serialized bridge", async () => {
  const calls = [];
  const browser = createBrowserScriptApi(async (operation, input) => {
    calls.push(JSON.parse(JSON.stringify({operation,input})));
    return {observationId:"fresh", value:2};
  });
  const locator = browser.getTab("one").getByRole("button", {name:/save/i}).nth(1);
  assert.equal(await locator.count(), 2);
  await locator.click();
  assert.deepEqual(calls.at(-1).input.target, {role:"button",name:{source:"save",flags:"i"},exact:true,index:1});
});

test("tab.ax reads diffs and acts by element index without a new read", async () => {
  const calls = [];
  const printed = [];
  const images = [];
  const browser = createBrowserScriptApi(async (operation, input) => {
    calls.push({ operation, input });
    if (operation === "inspect")
      return { observationId: "o1", url: "https://example.test/", title: "Form", snapshot: "[e42] button \"Save\"", imageDataUrl: input.screenshot ? "data:image/png;base64,AAAA" : undefined };
    return { completed: 1 };
  }, { text: (value) => printed.push(value), image: (value) => images.push(value) });
  const tab = browser.getTab("one");
  await tab.ax.write();
  assert.deepEqual(calls[0].input, { tabId: "one", diff: true, baseline: true, screenshot: false });
  assert.equal(printed[0], 'Tab one: Form\nURL: https://example.test/\n[e42] button "Save"');
  await tab.ax.write("state", { disableDiffing: true });
  assert.equal(calls[1].input.diff, false);
  await tab.ax.write("screenshot");
  assert.deepEqual(calls[2].input, { tabId: "one", screenshot: true }, "screenshots do not move the diff baseline");
  assert.equal(printed.length, 2);
  assert.deepEqual(images, ["data:image/png;base64,AAAA"]);

  await tab.ax.click(42);
  await tab.ax.setValue(7, "openai.com");
  await tab.ax.pressKey(null, "Return");
  await tab.ax.typeText(null, "hello");
  await tab.ax.scroll(9, "up", 2);
  await tab.ax.selectText(7, "com", { prefix: "openai." });
  const actions = calls.filter((call) => call.operation === "act").map((call) => call.input);
  assert.deepEqual(actions[0], { tabId: "one", kind: "click", target: { ref: "e42" }, observe: false });
  assert.deepEqual(actions[1].target, { ref: "e7" });
  assert.equal(actions[1].text, "openai.com");
  assert.deepEqual(actions[2], { tabId: "one", kind: "press", key: "Return", observe: false });
  assert.equal(actions[3].target, undefined);
  assert.deepEqual([actions[4].deltaX, actions[4].deltaY], [0, -800]);
  assert.equal(actions[5].prefix, "openai.");
  assert.ok(actions.every((action) => action.observationId === undefined));

  await assert.rejects(tab.ax.click(0), /positive numbers/);
  await assert.rejects(tab.ax.scroll(3, "sideways"), /up, down, left, or right/);
  await assert.rejects(tab.ax.scroll([100, 200], "down"), /fresh screenshot/, "point scrolling needs a viewed screenshot");
});

test("tabs expose logs, explicit retention and mobile view", async () => {
  const calls = [];
  const browser = createBrowserScriptApi(async (operation, input) => {
    calls.push({ operation, input });
    return { entries: [], cursor: 0 };
  });
  const tab = browser.getTab("one");
  await tab.logs({ afterSequence: 3, levels: ["error"] });
  await tab.keepOpen();
  await tab.setMobile();
  await tab.setMobile(false);
  assert.deepEqual(calls, [
    { operation: "logs", input: { tabId: "one", afterSequence: 3, levels: ["error"] } },
    { operation: "keep_open", input: { tabId: "one" } },
    { operation: "mobile", input: { tabId: "one", mobile: true } },
    { operation: "mobile", input: { tabId: "one", mobile: false } },
  ]);
});

test("a screenshot viewed through one handle grounds coordinate input through another", async () => {
  const calls = [];
  const browser = createBrowserScriptApi(async (operation, input) => {
    calls.push({ operation, input });
    if (operation === "tabs") return { tabs: [{ id: "only" }] };
    if (operation === "inspect") return { observationId: input.screenshot ? "shot-1" : "text-1", imageDataUrl: input.screenshot ? "data:image/png;base64,AAAA" : undefined };
    return { completed: 1 };
  });
  await browser.getTab().screenshot();
  await browser.getTab().cua.click({ x: 10, y: 20 });
  assert.equal(calls.at(-1).input.observationId, "shot-1");
  await assert.rejects(browser.getTab("only").cua.click({ x: 10, y: 20 }), /fresh screenshot/, "the click used up the screenshot");
  await browser.getTab("only").inspect();
  await assert.rejects(browser.getTab().cua.click({ x: 1, y: 1 }), /latest read of this tab has no screenshot/);
});

test("tab.url and tab.title follow the latest read, action and listing instead of a stale copy", async () => {
  let url = "https://example.test/start";
  const browser = createBrowserScriptApi(async (operation, input) => {
    if (operation === "open") return { tabId: "new", url, title: "Start", snapshot: "Start" };
    if (operation === "tabs") return { enabled: true, paused: false, busy: false, tabs: [{ id: "new", url, title: "Listed" }, { id: "other", url: "https://other.test/", title: "Other" }] };
    if (input?.kind === "navigate") url = input.url;
    return { url, title: "Next", observationId: "o1" };
  });
  const tab = await browser.open("https://example.test/start");
  assert.equal(tab.url, "https://example.test/start");
  assert.equal(tab.title, "Start");
  await tab.goto("https://example.test/next");
  assert.equal(tab.url, "https://example.test/next", "an action refreshes the URL");
  const handle = browser.getTab("new");
  assert.equal(handle.url, "https://example.test/next", "every handle to a tab shares its latest page");
  url = "https://example.test/moved";
  const state = await browser.tabs();
  assert.deepEqual(Object.keys(state), ["enabled", "paused", "busy", "tabs"], "browser.tabs() returns the browser state");
  assert.equal(tab.url, "https://example.test/moved", "a listing refreshes the URL");
  assert.equal(tab.title, "Listed");
  assert.equal(browser.getTab("other").url, "https://other.test/");
  assert.equal(browser.getTab("unread").url, undefined);
});
