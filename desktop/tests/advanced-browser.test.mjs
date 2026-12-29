import assert from "node:assert/strict";
import test from "node:test";
import { startAdvancedBrowserBenchmark } from "./fixtures/advanced-browser.mjs";

test("advanced browser grader rejects incomplete state and requires persisted outcomes", async () => {
  const fixture = await startAdvancedBrowserBenchmark({ seed: 7 });
  try {
    const grade = async () =>
      (
        await fetch(fixture.origin + "/grade", {
          headers: { authorization: `Bearer ${fixture.token}` },
        })
      ).json();
    const post = async (path, data) =>
      fetch(fixture.origin + "/api/" + path, {
        method: "POST",
        body: JSON.stringify(data),
      });
    assert.equal((await fetch(fixture.origin + "/grade")).status, 403);
    assert.ok((await grade()).grades.every((g) => !g.pass));
    const row = fixture.state().queue.find((r) => r.customer === "Cedar 7");
    const edited = {
      ...row,
      owner: "Morgan",
      priority: "Urgent",
      due: "2026-11-12",
      notes: "Compare invoices before closing",
    };
    assert.equal(
      (await post("queue", { ...edited, status: "Resolved" })).status,
      422,
    );
    await post("queue", edited);
    edited.notes += "\nCredit confirmed by finance";
    await post("queue", edited);
    await post("queue", { ...edited, status: "Resolved" });
    const request = {
      submissionId: "one",
      title: "Studio refresh 7",
      department: "Operations",
      costCenter: "OPS-42",
      lines: [
        { name: "Monitor arm", quantity: 3 },
        { name: "USB hub", quantity: 2 },
      ],
      due: "2026-11-20",
      delivery: "Standard",
      approver: "Team lead",
    };
    assert.equal((await post("purchase", request)).status, 422);
    await post("draft", { action: "add", name: "Desk lamp" });
    await post("draft", { action: "remove", name: "Desk lamp" });
    assert.equal(
      (await post("purchase", { ...request, approver: "Finance" })).status,
      200,
    );
    assert.equal(
      (await post("purchase", { ...request, approver: "Finance" })).status,
      409,
    );
    await post("reconcile", {
      paid: ["A-17", "A-18", "B-22"],
      total: 2210,
      exception: "",
    });
    assert.equal(
      (await grade()).grades.find((g) => g.id === "reconcile").pass,
      false,
    );
    await post("reconcile", {
      paid: ["A-17", "B-22"],
      total: 1730,
      exception: "A-18",
    });
    await post("policy", {
      hotel: 160,
      receipt: 40,
      days: 5,
      version: "2025-06",
      sources: "/policy/archive",
    });
    assert.equal(
      (await grade()).grades.find((g) => g.id === "policy").pass,
      false,
    );
    await post("policy", {
      hotel: 210,
      receipt: 25,
      days: 10,
      version: "2026-10",
      sources: "/policy/current /policy/us",
    });
    assert.ok((await grade()).grades.every((g) => g.pass));
    const unrelatedChange = fixture.state();
    unrelatedChange.queue[0].due = "2026-12-01";
    assert.equal(fixture.tasks[0].grade(unrelatedChange), false);
    const amountChange = fixture.state();
    amountChange.invoices[0].amount = 0;
    assert.equal(fixture.tasks[2].grade(amountChange), false);
    fixture.reset();
    assert.ok((await grade()).grades.every((g) => !g.pass));
  } finally {
    await fixture.close();
  }
});

test("reserved variants change required decisions rather than only record names", async () => {
  const { benchmarkData, initialState, scenarios } =
    await import("./fixtures/advanced-browser.mjs");
  const beforeAmendment = benchmarkData(101);
  assert.equal(beforeAmendment.total, 445);
  assert.equal(beforeAmendment.bookingDate, "2026-10-15");
  assert.equal(benchmarkData(108).total, 242);
  assert.equal(benchmarkData(108).approver, "Team lead");
  const state = initialState(101),
    tasks = scenarios(101);
  assert.equal(state.invoices[0].amount, 505);
  assert.equal(state.invoices[2].amount, 990);
  state.policyAnswer = {
    hotel: 210,
    receipt: 25,
    days: 10,
    version: "2026-10",
    sources: "/policy/current /policy/us",
  };
  assert.equal(tasks.find((t) => t.id === "policy").grade(state), false);
  state.policyAnswer = {
    hotel: 190,
    receipt: 30,
    days: 8,
    version: "2026-10",
    sources: "/policy/current /policy/us",
  };
  assert.equal(tasks.find((t) => t.id === "policy").grade(state), true);
  state.invoices[0].paid = true;
  state.invoices[2].paid = true;
  state.reconciliation = { total: 1730, exception: "A-18" };
  assert.equal(tasks.find((t) => t.id === "reconcile").grade(state), false);
  state.reconciliation.total = 1495;
  assert.equal(tasks.find((t) => t.id === "reconcile").grade(state), true);
});
