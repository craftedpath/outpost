import test from "node:test";
import assert from "node:assert/strict";
import { openThreadCountLabel, placeSections, placeSummary, placeThreads, threadState } from "../src/lib/places.ts";
import { codebaseLiveSummary, liveCodebaseSections, openThreadCountLabel as desktopCountLabel } from "../../desktop/src/codebases.js";

const thread = (key, status = "idle", unread = false, updatedAt = 0) => ({ key, threadId: key, title: key, status, unread, pinned: false, updatedAt, preview: "", lineage: key, branch: "" });
const place = (id, threads, kind = "folder") => ({ id, name: id, kind, path: "", updatedAt: 0, threads });

test("a place counts its open threads, the ones waiting on you, and the ones running", () => {
  const summary = placeSummary(place("orbit", [
    thread("a", "idle", true, 30),
    thread("b", "approval", false, 20),
    thread("c", "input", false, 10),
    thread("d", "working", true, 40),
    thread("e", "idle", false, 5),
  ]));
  assert.deepEqual(summary, { open: 5, waiting: 3, working: 1, lastActivityAt: 40 });
});

test("an unread result waits on you; an unread thread that is still working does not yet", () => {
  assert.equal(placeSummary(place("p", [thread("a", "idle", true)])).waiting, 1);
  assert.equal(placeSummary(place("p", [thread("a", "working", true)])).waiting, 0);
});

test("other places with an open thread that is not working list under Needs you, waiting first", () => {
  const places = [
    place("agent", [thread("a1", "idle", true)], "agent"),
    place("quiet", [thread("q1", "idle", false, 90)]),
    place("unread", [thread("u1", "idle", true, 10)]),
    place("busy", [thread("b1", "working", false, 80), thread("b2", "working", false, 70)]),
    place("mixed", [thread("m1", "working", false, 60), thread("m2", "idle", false, 50)]),
    place("empty", []),
  ];
  const sections = placeSections(places, "agent");
  assert.deepEqual(sections.needsYou.map((item) => item.id), ["unread", "quiet", "mixed"]);
  assert.deepEqual(sections.running.map((row) => row.thread.key), ["b1", "b2", "m1"], "every running thread, whatever else its place holds");
  assert.equal(sections.waitingCount, 1, "the current place's own unread thread is not counted elsewhere");
  assert.equal(sections.workingCount, 3);
  assert.equal(sections.summaries.get("agent").open, 1);
});

test("the count label matches the desktop's", () => {
  for (const count of [0, 1, 4, 99, 100, 250]) assert.equal(openThreadCountLabel(count), desktopCountLabel(count));
  assert.equal(openThreadCountLabel(4), "(4)");
  assert.equal(openThreadCountLabel(0), "");
});

test("the phone sorts and counts places as the desktop sidebar does", () => {
  // The same threads as desktop conversations, run through the desktop's own functions.
  const now = new Date("2026-11-11T12:00:00.000Z");
  const message = (id, author, minute) => ({ id, author, text: id, createdAt: new Date(now.getTime() - minute * 60_000).toISOString() });
  const codebase = (id, fields) => ({ id, name: id, workspace: `/${id}`, kind: "codebase", messages: [], previousChats: [], status: "idle", ...fields });
  const read = (id, minute) => ({ messages: [message(`${id}-u`, "user", minute + 1), message(`${id}-b`, "bot", minute)], lastReadMessageId: `${id}-b` });
  const unread = (id, minute) => ({ messages: [message(`${id}-u`, "user", minute + 1), message(`${id}-b`, "bot", minute)], lastReadMessageId: `${id}-u` });
  const desktop = [
    codebase("quiet", read("quiet", 5)),
    codebase("unread", unread("unread", 50)),
    codebase("busy", { ...read("busy", 8), status: "working", runId: "run-1" }),
    codebase("mixed", { ...read("mixed", 20), previousChats: [{ id: "t1", ...read("mixed-t1", 12), status: "working", runId: "run-2" }] }),
  ];
  const expected = liveCodebaseSections(desktop, null, null, now);
  const phone = desktop.map((item) => {
    const summary = codebaseLiveSummary(item, null, now);
    // One phone thread per open desktop thread, with the status and unread flag the Mac projects.
    const rows = [];
    for (let index = 0; index < summary.working; index += 1) rows.push(thread(`${item.id}-w${index}`, "working", false, summary.lastActivityAt));
    for (let index = 0; index < summary.waiting; index += 1) rows.push(thread(`${item.id}-u${index}`, "idle", true, summary.lastActivityAt));
    while (rows.length < summary.open) rows.push(thread(`${item.id}-r${rows.length}`, "idle", false, summary.lastActivityAt));
    return place(item.id, rows);
  });
  const sections = placeSections(phone, undefined);
  assert.deepEqual(sections.needsYou.map((item) => item.id), expected.waiting.map((item) => item.id));
  assert.deepEqual(sections.running.map((row) => row.place.id).sort(), expected.runningThreads.map((row) => row.place.id).sort());
  assert.equal(sections.waitingCount, expected.waitingCount);
  assert.equal(sections.workingCount, expected.workingCount);
});

test("Home separates active decisions from read chats and unread results in the same folder", async () => {
  const {homeSections}=await import("../src/lib/places.ts");
  const rows=homeSections([place("here",[thread("quiet"),thread("finished","idle",true),thread("approval","approval",true,8)]),
    place("elsewhere",[thread("active","working",true),thread("question","input",false,12)])]);
  assert.deepEqual(rows.map(s=>s.rows.map(r=>r.thread.key)),[["question","approval"],["active"],["finished"]]);
  assert.equal(homeSections(null).flatMap(s=>s.rows).length,0);
});

test("Running and Snoozed match the desktop's shelf, from what the Mac projects", async () => {
  const { remotePlaces } = await import("../../desktop/src/remoteProjection.js");
  const now = new Date("2026-11-11T12:00:00.000Z");
  const at = (minute) => now.getTime() - minute * 60_000;
  const chat = (id, extra = {}) => ({ id, chatTitle: id, status: "idle", messages: [{ id: `${id}-u`, author: "user", text: id, createdAt: new Date(at(90)).toISOString() }, { id: `${id}-b`, author: "bot", text: "Done", createdAt: new Date(at(89)).toISOString() }], lastReadMessageId: `${id}-b`, ...extra });
  const run = (id, minute) => ({ id, chatTitle: id, status: "working", runId: `${id}-run`, messages: [{ id: `${id}-u`, author: "user", text: id, createdAt: new Date(at(minute)).toISOString() }, { id: `${id}-w`, author: "bot", runId: `${id}-run`, text: "", work: { status: "working", startedAt: at(minute), items: [] } }] });
  const folder = (id, previousChats) => ({ id, name: id, workspace: `/${id}`, kind: "codebase", messages: [], previousChats, status: "idle" });
  const desktop = [
    folder("one", [run("one-old", 30), run("one-new", 1), chat("later", { snoozedUntil: now.getTime() + 9_000_000 }), chat("woke", { snoozedUntil: at(5) })]),
    folder("two", [run("two-mid", 10), chat("sooner", { snoozedUntil: now.getTime() + 1_000_000 }), chat("never", { snoozedUntil: "indefinite" })]),
  ];
  const expected = liveCodebaseSections(desktop, "one", null, now);
  const phone = remotePlaces(desktop, { now });
  const sections = placeSections(phone, "one", now.getTime());
  const ids = (rows) => rows.map((row) => row.thread.threadId ?? row.thread.id);
  assert.deepEqual(ids(sections.running), ["one-new", "one-old", "two-mid"], "a folder's runs stay together, newest run's folder first");
  assert.deepEqual(ids(sections.running), ids(expected.runningThreads));
  assert.deepEqual(ids(sections.snoozed), ["sooner", "later", "never"]);
  assert.deepEqual(ids(sections.snoozed), ids(expected.snoozed));
  assert.deepEqual(sections.needsYou.map((place) => place.id), expected.waiting.map((place) => place.id));
  for (const place of phone) assert.deepEqual(sections.summaries.get(place.id), expected.summaries[place.id]);
  assert.deepEqual(placeThreads(phone.find((place) => place.id === "one"), now.getTime()).map((row) => row.threadId), ["woke"], "running and snoozed chats are not listed twice");
});

test("a row's state falls back to its status on Macs that do not send one", () => {
  assert.equal(threadState({ ...thread("a", "idle", true), state: "failed" }), "failed");
  assert.equal(threadState({ ...thread("a", "idle", true), state: "" }), "");
  assert.deepEqual([["working", true], ["approval", false], ["idle", true], ["idle", false]].map(([status, unread]) => threadState(thread("a", status, unread))), ["working", "approval", "finished", ""]);
});
