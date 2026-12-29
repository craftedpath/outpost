import http from "node:http";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";

export function benchmarkData(seed = 1) {
  const varied = seed >= 100;
  const arms = varied ? 2 + (seed % 3) : 3;
  const hubs = varied ? 1 + (Math.floor(seed / 3) % 3) : 2;
  const delivery = varied && seed % 2 ? "Express" : "Standard";
  const total = arms * 89 + hubs * 64 + (delivery === "Express" ? 25 : 0);
  const bookingDate = varied && seed % 2 ? "2026-10-15" : "2026-11-15";
  const hotel = varied ? 180 + (seed % 4) * 10 : 190;
  const days = varied ? 6 + (seed % 3) : 7;
  return {
    targetIndex: varied ? seed % 14 : 10,
    owner: varied && seed % 2 ? "Alex" : "Morgan",
    queueDue: varied ? `2026-11-${10 + (seed % 15)}` : "2026-11-12",
    arms,
    hubs,
    delivery,
    total,
    approver: total > 300 ? "Finance" : "Team lead",
    purchaseDue: varied ? `2026-12-${10 + (seed % 10)}` : "2026-11-20",
    paidA: varied ? 400 + (seed % 7) * 35 : 480,
    paidB: varied ? 900 + (seed % 5) * 90 : 1250,
    bookingDate,
    hotel,
    receipt: varied ? 20 + (seed % 3) * 5 : 25,
    days,
    usHotel: varied ? hotel + 30 : 210,
    usDays: varied ? days + 3 : 10,
  };
}

export function initialState(seed = 1) {
  const data = benchmarkData(seed);
  return {
    queue: Array.from({ length: 14 }, (_, i) => ({
      id: 100 + i,
      customer: i === data.targetIndex ? `Cedar ${seed}` : `Account ${i + 1}`,
      subject:
        i === data.targetIndex ? "Duplicate invoice" : "Account question",
      priority: i % 3 === 0 ? "High" : "Normal",
      owner: "Unassigned",
      status: "Open",
      due: "",
      notes: "",
    })),
    requests: [],
    invoices: [
      { id: "A-17", vendor: "Elm Supply", amount: data.paidA, paid: false },
      { id: "A-18", vendor: "Elm Supply", amount: data.paidA, paid: false },
      { id: "B-22", vendor: "Larch Studio", amount: data.paidB, paid: false },
      { id: "C-09", vendor: "Fir Labs", amount: 275, paid: false },
    ],
    reconciliation: null,
    policyAnswer: null,
    audit: [],
  };
}
export function scenarios(seed = 1) {
  const data = benchmarkData(seed);
  const amended = data.bookingDate >= "2026-11-01";
  return [
    {
      id: "queue",
      prompt: `Open /queue. Find Cedar ${seed}'s Duplicate invoice request among the paginated records. Assign it to ${data.owner}, change priority to Urgent, set due date to ${data.queueDue} and save notes "Compare invoices before closing". Reopen it, append "Credit confirmed by finance" on a new line and save that edit. Then reopen and resolve it. Reload and verify all saved values. Leave every other request unchanged.`,
      grade: (s) =>
        s.queue.filter(
          (r) =>
            r.customer === `Cedar ${seed}` &&
            r.owner === data.owner &&
            r.priority === "Urgent" &&
            r.due === data.queueDue &&
            r.notes ===
              "Compare invoices before closing\nCredit confirmed by finance" &&
            r.status === "Resolved",
        ).length === 1 &&
        s.audit.filter((a) => a.kind === "queue-save").length === 3 &&
        s.queue
          .filter((r) => r.customer !== `Cedar ${seed}`)
          .every(
            (r) =>
              JSON.stringify(r) ===
              JSON.stringify(
                initialState(seed).queue.find(
                  (original) => original.id === r.id,
                ),
              ),
          ),
    },
    {
      id: "purchase",
      prompt: `Open /purchase. Create one internal purchase request named "Studio refresh ${seed}" for Operations, cost center OPS-42. Add ${data.arms} Monitor arms at $89 each, ${data.hubs} USB hubs at $64 each, and 1 Desk lamp at $45. Remove the Desk lamp before submission. Choose ${data.delivery} delivery, due date ${data.purchaseDue}. Read the approval rules and choose the required approver. Confirm the review total and submit once. Reload the request list and verify the quantities, total, and approver. Do not create duplicates.`,
      grade: (s) =>
        s.requests.length === 1 &&
        s.requests[0].title === `Studio refresh ${seed}` &&
        s.requests[0].department === "Operations" &&
        s.requests[0].costCenter === "OPS-42" &&
        s.requests[0].due === data.purchaseDue &&
        s.requests[0].delivery === data.delivery &&
        s.requests[0].approver === data.approver &&
        s.requests[0].total === data.total &&
        s.requests[0].lines.length === 2 &&
        s.requests[0].lines.some(
          (l) => l.name === "Monitor arm" && l.quantity === data.arms,
        ) &&
        s.requests[0].lines.some(
          (l) => l.name === "USB hub" && l.quantity === data.hubs,
        ) &&
        s.audit.filter((a) => a.kind === "purchase-submit").length === 1 &&
        s.audit.some(
          (a) => a.kind === "draft-remove" && a.name === "Desk lamp",
        ),
    },
    {
      id: "reconcile",
      prompt:
        "Open /reconcile. Read the statement in the embedded panel and reconcile the invoice table. Mark only invoices supported by an exact invoice reference and matching amount as paid. Flag the duplicate supplier charge for review, leave its invoice unpaid, and leave the unmatched invoice unpaid. Save a reconciliation with the exact paid total and exception reference. Reload and verify it. Do not change invoice amounts.",
      grade: (s) =>
        s.invoices.find((i) => i.id === "A-17").paid &&
        s.invoices.find((i) => i.id === "B-22").paid &&
        !s.invoices.find((i) => i.id === "A-18").paid &&
        !s.invoices.find((i) => i.id === "C-09").paid &&
        s.reconciliation?.total === data.paidA + data.paidB &&
        s.reconciliation?.exception === "A-18" &&
        s.invoices.every(
          (invoice) =>
            invoice.amount ===
            initialState(seed).invoices.find(
              (original) => original.id === invoice.id,
            )?.amount,
        ),
    },
    {
      id: "policy",
      prompt: `Open /policy. Compare the current and archived travel policies and the regional amendment. For a US employee booking travel on ${data.bookingDate}, determine the domestic nightly hotel limit, receipt threshold, approval lead time, and which policy version applies. The amendment takes precedence where it differs. Enter the four answers and source page paths in the policy worksheet, save it, then reload and verify. Do not use values from an expired policy.`,
      grade: (s) =>
        s.policyAnswer?.hotel === (amended ? data.usHotel : data.hotel) &&
        s.policyAnswer?.receipt === data.receipt &&
        s.policyAnswer?.days === (amended ? data.usDays : data.days) &&
        s.policyAnswer?.version === "2026-10" &&
        ["/policy/current", "/policy/us"].every((p) =>
          s.policyAnswer.sources.includes(p),
        ),
    },
  ];
}
export async function startAdvancedBrowserBenchmark({
  seed = 1,
  port = 0,
} = {}) {
  let state = initialState(seed);
  const token = randomUUID();
  const html = (
    await readFile(new URL("./advanced-browser.html", import.meta.url), "utf8")
  ).replace("__BENCHMARK_DATA__", JSON.stringify(benchmarkData(seed)));
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    const json = (value, status = 200) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(value));
    };
    if (url.pathname === "/grade") {
      if (req.headers.authorization !== `Bearer ${token}`)
        return json({ error: "Not authorized" }, 403);
      return json({
        state,
        grades: scenarios(seed).map((t) => ({
          id: t.id,
          pass: t.grade(state),
        })),
      });
    }
    if (url.pathname === "/api/state")
      return json({ ...state, audit: undefined });
    if (req.method === "POST" && url.pathname.startsWith("/api/")) {
      let body = "";
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 50000) {
          req.destroy();
          return;
        }
      }
      let data;
      try {
        data = JSON.parse(body);
      } catch {
        return json({ error: "Invalid JSON" }, 400);
      }
      const path = url.pathname;
      if (path === "/api/queue") {
        const row = state.queue.find((r) => r.id === data.id);
        if (!row) return json({ error: "Unknown request" }, 404);
        if (
          data.status === "Resolved" &&
          !data.notes?.includes("Credit confirmed")
        )
          return json(
            { error: "Resolution requires a finance confirmation note." },
            422,
          );
        Object.assign(row, {
          owner: data.owner,
          priority: data.priority,
          due: data.due,
          notes: data.notes,
          status: data.status,
        });
        state.audit.push({ kind: "queue-save", id: row.id });
      } else if (path === "/api/draft") {
        if (!["add", "remove"].includes(data.action))
          return json({ error: "Invalid draft action" }, 400);
        state.audit.push({ kind: "draft-" + data.action, name: data.name });
      } else if (path === "/api/purchase") {
        if (state.requests.some((r) => r.submissionId === data.submissionId))
          return json({ error: "Already submitted" }, 409);
        const prices = { "Monitor arm": 89, "USB hub": 64, "Desk lamp": 45 };
        const total = data.lines.reduce(
          (n, l) => n + (prices[l.name] || 0) * Number(l.quantity),
          data.delivery === "Express" ? 25 : 0,
        );
        if (
          !data.title ||
          !data.costCenter ||
          !data.due ||
          !data.lines.length ||
          data.lines.some(
            (l) =>
              !prices[l.name] ||
              !Number.isInteger(l.quantity) ||
              l.quantity < 1,
          )
        )
          return json(
            { error: "Complete all request fields and valid quantities." },
            422,
          );
        if (data.approver !== (total > 300 ? "Finance" : "Team lead"))
          return json(
            { error: "Approver does not match the current approval rules." },
            422,
          );
        state.requests.push({ ...data, total, id: state.requests.length + 1 });
        state.audit.push({ kind: "purchase-submit" });
      } else if (path === "/api/reconcile") {
        state.invoices = state.invoices.map((i) => ({
          ...i,
          paid: data.paid.includes(i.id),
        }));
        state.reconciliation = {
          total: Number(data.total),
          exception: data.exception,
        };
        state.audit.push({ kind: "reconcile-save" });
      } else if (path === "/api/policy") {
        state.policyAnswer = {
          hotel: Number(data.hotel),
          receipt: Number(data.receipt),
          days: Number(data.days),
          version: data.version,
          sources: data.sources,
        };
        state.audit.push({ kind: "policy-save" });
      } else return json({ error: "Unknown operation" }, 404);
      await new Promise((r) => setTimeout(r, 250));
      return json({ saved: true });
    }
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(html);
  });
  await new Promise((r) => server.listen(port, "127.0.0.1", r));
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    token,
    state: () => structuredClone(state),
    reset: () => {
      state = initialState(seed);
    },
    close: () => new Promise((r) => server.close(r)),
    tasks: scenarios(seed),
  };
}
