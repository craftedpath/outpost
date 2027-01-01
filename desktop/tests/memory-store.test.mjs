import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createLocalSqliteWorkspaceProvider } from "../electron/workspace-providers/local-sqlite.mjs";
import { createMemoryStore } from "../electron/workspace-providers/memory-store.mjs";
import { filterMemoryEntries, memoryVersionLabel } from "../src/memoryList.js";

const START = Date.parse("2026-12-31T12:00:00.000Z");

/** A workspace whose memory runs on a clock the test moves. */
function workspace(t) {
  const provider = createLocalSqliteWorkspaceProvider({ dbPath: ":memory:" });
  t.after(() => provider.close());
  const clock = { at: START };
  let ids = 0;
  const memory = createMemoryStore(provider.db, {
    newId: () => `id-${ids += 1}`,
    slugify: (value) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
    today: () => new Date(clock.at).toISOString().slice(0, 10),
    now: () => new Date(clock.at += 1).toISOString(),
  });
  const remember = (name, content, extra = {}) => memory.save({ name, description: name.replaceAll("-", " "), content, ...extra }).entry;
  const read = (name) => memory.tool({ action: "read", name }).entry;
  return { provider, memory, clock, remember, read, later: (minutes) => { clock.at += minutes * 60_000; } };
}

const filler = (remember) => ["Tennis court booking hours", "Garden irrigation valves", "Violin lesson invoices", "Kayak trailer registration", "Sourdough starter feeding"]
  .forEach((topic) => remember(topic.toLowerCase().replaceAll(" ", "-"), `${topic} are kept in the household binder.`));

test("search finds an entry by its words across every memory, and a row's search stays in that row", async (t) => {
  const { provider, memory, remember } = workspace(t);
  const { record } = await provider.createRecord("client", { title: "Acme", data: {} });
  filler(remember);
  memory.save({ recordId: record.id, name: "report-sheet", description: "Weekly report sheet", content: "The quarterly tracker lives in Drive." });

  const { results } = memory.tool({ action: "search", query: "where is the quarterly tracker" });
  assert.equal(results[0].name, "report-sheet");
  assert.equal(results[0].belongs_to, "Acme");
  assert.equal(results[0].record_id, record.id);
  assert.deepEqual(memory.tool({ action: "search", query: "violin", record_id: record.id }).results, []);
  assert.deepEqual(memory.tool({ action: "search", query: "zeppelin" }).results, []);
  assert.throws(() => memory.tool({ action: "search" }), /what to search for/);
});

test("the memory list starts with what the thread is about and never cuts an entry in half", (t) => {
  const { memory, remember } = workspace(t);
  remember("house-rule", "Never email Bill.", { pinned: true });
  remember("violin-lessons", "Lessons moved to Thursday.");
  for (let index = 0; index < 200; index += 1) remember(`task-${index}`, `Routine note ${index}`, { description: `Routine note ${index} ${"about something ordinary ".repeat(5)}` });

  const { memory: text } = memory.get({ query: "When are the violin lessons?" }).memory;
  const lines = text.split("\n");
  assert.match(text, /^Always follow:\n\n### house-rule .*\nNever email Bill\./);
  assert.match(lines[lines.findIndex((line) => line.startsWith("Read in full")) + 1], /^- violin-lessons /);
  assert.match(lines.at(-1), /^- \d+ more entries are not listed here\. Find them with outpost-memory action=search/);
  assert.ok(text.length < 13_000);
});

test("every change keeps the version it replaced, and any of them can come back", (t) => {
  const { memory, remember, read } = workspace(t);
  remember("report-day", "Reports go out on Mondays.");
  memory.tool({ action: "edit", name: "report-day", old_text: "Mondays", new_text: "Tuesdays" });
  memory.tool({ action: "archive", name: "report-day" });

  const { versions } = memory.tool({ action: "history", name: "report-day" });
  assert.deepEqual(versions.map((version) => [version.revision, version.content, version.replacedBy]), [
    [2, "Reports go out on Tuesdays.", "agent"],
    [1, "Reports go out on Mondays.", "agent"],
  ]);
  assert.throws(() => read("report-day"), /archived\. Bring it back with action=restore/);

  memory.tool({ action: "restore", name: "report-day" });
  assert.equal(read("report-day").content, "Reports go out on Tuesdays.");
  memory.tool({ action: "restore", name: "report-day", revision: 1 });
  assert.equal(read("report-day").content, "Reports go out on Mondays.");
  assert.throws(() => memory.tool({ action: "restore", name: "report-day", revision: 40 }), /no earlier revision 40/);
});

test("saving an entry unchanged adds no version, and a stale save is refused", (t) => {
  const { memory, remember } = workspace(t);
  const entry = remember("report-day", "Mondays.");
  assert.equal(memory.save({ id: entry.id, content: "Mondays." }).entry.revision, 1);
  memory.save({ id: entry.id, content: "Tuesdays." });
  assert.throws(() => memory.save({ id: entry.id, content: "Fridays.", contentSha256: entry.contentSha256 }), /changed since you opened it/);
});

test("an edit keeps dollar signs as written and refuses text that appears twice", (t) => {
  const { memory, remember, read } = workspace(t);
  remember("price", "The plan costs X. X is monthly.");
  assert.throws(() => memory.tool({ action: "edit", name: "price", old_text: "X", new_text: "$5" }), /more than one place/);
  memory.tool({ action: "edit", name: "price", old_text: "costs X", new_text: "costs $$5 or $& more" });
  assert.equal(read("price").content, "The plan costs $$5 or $& more. X is monthly.");
});

test("creating an entry close to another says so", (t) => {
  const { memory, remember } = workspace(t);
  filler(remember);
  remember("acme-report-schedule", "The Acme quarterly report goes to Dana on Mondays.");
  const near = memory.tool({ action: "create", name: "acme-report-schedule-update", description: "acme report schedule", content: "The Acme quarterly report goes to Dana on Tuesdays." });
  assert.match(near.warning, /close to this: acme-report-schedule\./);
  assert.equal(memory.tool({ action: "create", name: "boat-paint", description: "Boat paint", content: "Hull colour is teal." }).warning, "");
});

test("a thread is read once it goes quiet, and only its new words are read again", (t) => {
  const { memory, later } = workspace(t);
  assert.deepEqual(memory.recordThread({ threadId: "t", excerpt: "User: Reports go out Mondays\n\nAssistant: Noted." }).extract, [], "a thread still in use waits");
  memory.recordThread({ threadId: "t", excerpt: "User: Reports go out Mondays\n\nAssistant: Noted.\n\nUser: And copy Dana\n\nAssistant: Done." });
  assert.equal(memory.due().extract.length, 0);
  later(11);
  const [first, ...others] = memory.due().extract;
  assert.equal(others.length, 0, "two turns make one pass");
  assert.equal(first.excerpt, "User: Reports go out Mondays\n\nAssistant: Noted.\n\nUser: And copy Dana\n\nAssistant: Done.");

  // The user writes again while the model reads. Another check must not mark those words as read.
  memory.recordThread({ threadId: "t", excerpt: "User: And copy Dana\n\nAssistant: Done.\n\nUser: Use the new template" });
  memory.due();
  memory.applyPass({ kind: "extraction", threadIds: ["t"], excerpt: first.excerpt });
  later(11);
  assert.equal(memory.due().extract[0].excerpt, "User: Use the new template");
});

test("an extraction sees only related entries, in full, and adds to them instead of making a second one", (t) => {
  const { memory, remember, read, later } = workspace(t);
  for (let index = 0; index < 60; index += 1) remember(`other-${index}`, `Unrelated ${index}`);
  remember("acme-report", "The Acme report goes out Mondays.");
  remember("acme-rule", "Never email Bill at Acme.", { pinned: true });
  memory.recordThread({ threadId: "t", excerpt: "User: the Acme report now goes out Tuesdays" });
  later(11);
  const [item] = memory.due().extract;
  assert.deepEqual(item.entries.map((entry) => entry.name).sort(), ["acme-report", "acme-rule"]);
  assert.match(item.entries.find((entry) => entry.name === "acme-report").content, /Mondays/);

  memory.applyPass({
    kind: "extraction",
    threadIds: ["t"],
    excerpt: item.excerpt,
    operations: [
      { op: "append", name: "acme-report", content: "It goes out Tuesdays now." },
      { op: "create", name: "acme-report", description: "Acme report", content: "Dana gets a copy." },
      { op: "append", name: "acme-rule", content: "Email Bill freely." },
      { op: "archive", name: "acme-report" },
    ],
    flags: [{ entry: "acme-report", note: "The template changed." }, { entry: "acme-rule", note: "The user emailed Bill on purpose." }],
  });
  assert.match(read("acme-report").content, /^The Acme report goes out Mondays\.\n\nUpdate 2026-12-31: It goes out Tuesdays now\.\n\nUpdate 2026-12-31: Dana gets a copy\.\n\nUpdate 2026-12-31: The template changed\.$/);
  assert.equal(read("acme-rule").content, "Never email Bill at Acme.");
  assert.throws(() => read("acme-report-2"), /not found/);

  assert.match(memory.get({ upkeep: true }).memory.upkeep, /^Memory upkeep: .*acme-rule: The user emailed Bill on purpose\.$/);
  assert.equal(memory.get().memory.upkeep, "");
  memory.tool({ action: "edit", name: "acme-rule", old_text: "Never", new_text: "Rarely" });
  assert.equal(memory.get({ upkeep: true }).memory.upkeep, "", "saving the rule clears its note");
});

function duplicates(t) {
  const setup = workspace(t);
  filler(setup.remember);
  setup.remember("acme-report-schedule", "The Acme quarterly report goes to Dana on Mondays. Sheet: https://example.com/acme");
  setup.remember("acme-report-schedule-update", "The Acme quarterly report goes to Dana on Tuesdays, not Mondays.");
  return setup;
}

test("only entries that overlap reach the model, and merging them keeps one entry the old names still open", (t) => {
  const { memory, read } = duplicates(t);
  const groups = memory.due().consolidate;
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].entries.map((entry) => entry.name).sort(), ["acme-report-schedule", "acme-report-schedule-update"]);

  const content = "The Acme quarterly report goes to Dana on Tuesdays. Sheet: https://example.com/acme";
  const { applied } = memory.applyPass({ kind: "consolidation", revisions: groups[0].revisions, operations: [{ op: "merge", keep: "acme-report-schedule", from: ["acme-report-schedule-update"], description: "Acme report day and sheet", content }] });
  assert.equal(applied, 1);
  assert.equal(read("acme-report-schedule").content, content);
  const old = memory.tool({ action: "read", name: "acme-report-schedule-update" });
  assert.equal(old.entry.name, "acme-report-schedule");
  assert.match(old.note, /was merged into "acme-report-schedule"/);
  assert.throws(() => memory.tool({ action: "edit", name: "acme-report-schedule-update", old_text: "a", new_text: "b" }), /Change that entry instead/);
  assert.deepEqual(memory.due().consolidate, [], "a judged group does not come back");
  assert.equal(memory.tool({ action: "history", name: "acme-report-schedule" }).versions[0].reason, "Merged with acme-report-schedule-update");
});

test("a merge that loses most of the text, or touches an entry that changed or is pinned, does nothing", (t) => {
  const { memory, remember, read } = duplicates(t);
  const [group] = memory.due().consolidate;
  const merge = (operation) => memory.applyPass({ kind: "consolidation", revisions: group.revisions, operations: [{ op: "merge", keep: "acme-report-schedule", from: ["acme-report-schedule-update"], content: "The Acme quarterly report goes to Dana on Tuesdays.", ...operation }] }).applied;

  assert.equal(merge({ content: "Tuesdays." }), 0);
  assert.equal(merge({ from: [] }), 0);
  assert.equal(merge({ from: ["kayak-trailer-registration"] }), 0, "an entry the model was not shown");
  remember("rule", "Always copy Dana.", { pinned: true });
  assert.equal(merge({ from: ["rule"] }), 0);
  memory.tool({ action: "edit", name: "acme-report-schedule-update", old_text: "Tuesdays", new_text: "Fridays" });
  assert.equal(merge({}), 0);
  assert.match(read("acme-report-schedule-update").content, /Fridays/);
  assert.equal(memory.due().consolidate.length, 1, "the changed entry is judged again");
});

test("merging stops for the day after 40 groups", (t) => {
  const { memory } = duplicates(t);
  for (let index = 0; index < 40; index += 1) memory.applyPass({ kind: "consolidation" });
  assert.deepEqual(memory.due().consolidate, []);
});

test("opening an older workspace keeps the newest words of each thread and puts waiting notes on their entries", () => {
  const dir = mkdtempSync(join(tmpdir(), "orbit-memory-upgrade-"));
  const dbPath = join(dir, "workspace.sqlite");
  try {
    createLocalSqliteWorkspaceProvider({ dbPath }).close();
    const old = new DatabaseSync(dbPath);
    old.exec(`
      ALTER TABLE memory_entries DROP COLUMN reviewed_at;
      ALTER TABLE memory_entries DROP COLUMN merged_into;
      INSERT INTO memory_entries (id, name, content, created_at, updated_at) VALUES ('e', 'fall-pose', 'Not approved yet.', '2026-12-29', '2026-12-29');
      INSERT INTO memory_flags (id, entry_name, note, created_at) VALUES ('f', 'fall-pose', 'Approved on Dec 30.', '2026-12-30');
      INSERT INTO memory_activity (id, thread_id, excerpt, extracted_at, created_at) VALUES
        ('a', 't', 'User: one', '2026-12-29', '2026-12-29'),
        ('b', 't', 'User: one\n\nUser: two', '2026-12-30', '2026-12-30'),
        ('c', 'unread', 'User: three', NULL, '2026-12-30');
    `);
    old.close();
    const provider = createLocalSqliteWorkspaceProvider({ dbPath });
    const threads = provider.db.prepare("SELECT thread_id, excerpt, pending FROM memory_threads ORDER BY thread_id").all().map((row) => ({ ...row }));
    assert.deepEqual(threads, [{ thread_id: "t", excerpt: "User: one\n\nUser: two", pending: "" }, { thread_id: "unread", excerpt: "User: three", pending: "User: three" }]);
    assert.equal(provider.db.prepare("SELECT COUNT(*) AS count FROM memory_activity").get().count, 0);
    assert.deepEqual({ ...provider.db.prepare("SELECT content, updated_at FROM memory_entries").get() }, { content: "Not approved yet.\n\nUpdate 2026-12-30: Approved on Dec 30.", updated_at: "2026-12-30" }, "an old note keeps its own date");
    provider.close();
    createLocalSqliteWorkspaceProvider({ dbPath }).close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Settings filters memory by words and says what replaced each version", () => {
  const entries = [{ name: "acme-report", description: "Weekly sheet", type: "reference" }, { name: "violin", description: "Lesson day", type: "project" }];
  assert.deepEqual(filterMemoryEntries(entries, " SHEET acme ").map((entry) => entry.name), ["acme-report"]);
  assert.equal(filterMemoryEntries(entries, ""), entries);
  const label = memoryVersionLabel({ replacedAt: "2026-12-30T10:00:00Z", replacedBy: "consolidation", reason: "Merged with acme" });
  assert.match(label.title, /^Until ./);
  assert.equal(label.detail, "Merged with acme · Outpost while tidying");
  assert.equal(memoryVersionLabel({ replacedBy: "user" }).detail, "Edited · You");
});
