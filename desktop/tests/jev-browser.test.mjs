import test from "node:test";
import assert from "node:assert/strict";
import {
  createJevReviewer,
  createJevBrowserRuntime,
} from "../electron/computers/jev-browser.mjs";
const tools = [
  "browser_open",
  "browser_inspect",
  "browser_tabs",
  "browser_execute",
].map((name) => ({ name }));

test("Jev reviews a proposed operation once and preserves runtime approval options", async () => {
  const calls = [];
  const options = { approvedForeground: true };
  const runtime = {
    tools,
    executeTool: async (...args) => {
      calls.push(args);
      return { text: '{"tabId":"one"}' };
    },
  };
  const decisions = [];
  const wrapped = createJevBrowserRuntime({
    runtime,
    goal: "Complete the requested form",
    review: async (state) => {
      assert.equal(state.proposedOperation.name, "browser_open");
      return { decision: "execute", model: "jev-test" };
    },
    onDecision: (e) => decisions.push(e),
  });
  await wrapped.executeTool(
    "browser_open",
    { url: "https://example.test" },
    options,
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0][2], options);
  assert.equal(decisions[0].model, "jev-test");
});

test("refresh and reconsider never execute the proposed write", async () => {
  const calls = [];
  let decision = "execute";
  const runtime = {
    tools,
    executeTool: async (name, args) => {
      calls.push({ name, args });
      return { text: '{"tabId":"one","snapshot":"Form"}' };
    },
  };
  const wrapped = createJevBrowserRuntime({
    runtime,
    goal: "Save once",
    review: async () => ({ decision }),
  });
  await wrapped.executeTool("browser_open", {});
  decision = "refresh";
  const refresh = await wrapped.executeTool("browser_execute", {
    code: "save()",
  });
  assert.equal(JSON.parse(refresh.text).executed, false);
  assert.equal(calls.at(-1).name, "browser_inspect");
  assert.equal(calls.at(-1).args.tabId, "one");
  decision = "reconsider";
  await wrapped.executeTool("browser_execute", { code: "save()" });
  assert.equal(calls.length, 2);
});

test("invalid decisions and cancellation fail closed", async () => {
  let calls = 0;
  const runtime = {
    tools,
    executeTool: async () => {
      calls++;
      return {};
    },
  };
  const wrapped = createJevBrowserRuntime({
    runtime,
    goal: "Save",
    review: async () => ({ decision: "unknown" }),
  });
  await assert.rejects(
    wrapped.executeTool("browser_open", {}),
    /Invalid browser review/,
  );
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    wrapped.executeTool("browser_open", {}, { signal: controller.signal }),
    /abort/i,
  );
  assert.equal(calls, 0);
});

test("Jev credentials remain in authorization and malformed server replies fail closed", async () => {
  const reviewer = createJevReviewer({
    readApiKey: async () => "private-key",
    fetchImpl: async (url, request) => {
      assert.equal(url, "https://api.typesafe.ai/v1/systemone");
      assert.equal(request.headers.Authorization, "Bearer private-key");
      assert.ok(!request.body.includes("private-key"));
      assert.equal(JSON.parse(request.body).model, "jev-latest");
      assert.equal(JSON.parse(request.body).questions.next.type, "choice");
      return {
        ok: true,
        json: async () => ({ answers: { next: { choice: "bad" } } }),
      };
    },
  });
  await assert.rejects(
    reviewer({ goal: "Inspect a form" }),
    /invalid browser decision/,
  );
});

test("Cua refresh never inspects a different Outpost page profile", async () => {
  const calls = [];
  let decision = "execute";
  const runtime = {
    tools: [...tools, { name: "cua_browser_batch" }],
    executeTool: async (name) => {
      calls.push(name);
      return { text: '{"tabId":"page-one"}' };
    },
  };
  const wrapped = createJevBrowserRuntime({
    runtime,
    goal: "Inspect a native dialog",
    review: async () => ({ decision }),
  });
  await wrapped.executeTool("browser_open", {});
  decision = "refresh";
  const result = await wrapped.executeTool("cua_browser_batch", { steps: [] });
  assert.equal(JSON.parse(result.text).executed, false);
  assert.deepEqual(calls, ["browser_open"]);
});

test("review uses actual browser observations rather than arbitrary script text", async () => {
  let state;
  const runtime = {
    tools,
    executeTool: async () => ({
      text: "invented state",
      observation: { tabId: "one", snapshot: "Actual form" },
    }),
  };
  const wrapped = createJevBrowserRuntime({
    runtime,
    goal: "Inspect",
    review: async (value) => {
      state = value;
      return { decision: "execute" };
    },
  });
  await wrapped.executeTool("browser_execute", {
    code: 'text("invented state")',
  });
  await wrapped.executeTool("browser_execute", { code: "next()" });
  assert.equal(state.observation.snapshot, "Actual form");
  assert.ok(!JSON.stringify(state.observation).includes("invented state"));
});

test("completion review observes actual outcomes without blocking workflow actions", async () => {
  const { createJevCompletionRuntime } =
    await import("../electron/computers/jev-browser.mjs");
  let calls = 0,
    checks = 0;
  const runtime = {
    tools,
    executeTool: async () => {
      calls++;
      return {
        text: "untrusted report",
        observation: { url: "https://example.test", snapshot: "Saved record" },
      };
    },
  };
  const wrapped = createJevCompletionRuntime({
    runtime,
    goal: "Save a record",
    verify: async (state) => {
      checks++;
      assert.equal(state.observations[0].snapshot, "Saved record");
      return { decision: "complete", model: "test" };
    },
  });
  await wrapped.executeTool("browser_execute", { code: "save()" });
  assert.equal(calls, 1);
  assert.equal(checks, 0);
  assert.equal(
    (await wrapped.verifyCompletion({ agentReport: "Done" })).decision,
    "complete",
  );
  assert.equal(checks, 1);
});
