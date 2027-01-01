import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { mergeTextChange } from "../electron/learning/text-merge.mjs";
import { createLocalSqliteWorkspaceProvider } from "../electron/workspace-providers/local-sqlite.mjs";

const BODY = "# Standup\n\n1. Read the todos.\n2. List blockers.\n3. Send it.";

async function withSkill(t, dbPath = ":memory:") {
  const provider = createLocalSqliteWorkspaceProvider({ dbPath });
  t.after(() => { try { provider.close(); } catch { /* the test closed it */ } });
  const { skill } = await provider.saveWorkspaceSkill({ name: "standup", description: "Daily standup", instructions: BODY });
  const current = async () => (await provider.getWorkspaceSkill(skill.id)).skill.file;
  const propose = async (from, to, extra = {}) => {
    const file = await current();
    return (await provider.createLearningProposal({ proposal_type: "revision", sop_id: skill.id, base_revision: file.revision, summary: "Change", proposed_content: file.content.replace(from, to), ...extra })).proposal;
  };
  return { provider, skill, current, propose };
}

test("approving a skill change saves the skill, its instructions and a new revision", async (t) => {
  const { provider, skill, current, propose } = await withSkill(t);
  const proposal = await propose("List blockers.", "List blockers first.");
  assert.equal(proposal.skill.name, "standup");
  assert.match(proposal.original_content, /List blockers\./);
  const reviewed = (await provider.reviewLearningProposal(proposal.id, "approve")).proposal;
  assert.equal(reviewed.status, "approved");
  assert.match((await current()).content, /List blockers first\./);
  assert.equal((await current()).revision, 2);
  assert.match(provider.db.prepare("SELECT instructions FROM skills WHERE id = ?").get(skill.id).instructions, /List blockers first\./);
  await assert.rejects(provider.reviewLearningProposal(proposal.id, "approve"), /no longer pending/);
});

test("rejecting leaves the skill alone", async (t) => {
  const { provider, current, propose } = await withSkill(t);
  const proposal = await propose("Send it.", "Post it.");
  assert.equal((await provider.reviewLearningProposal(proposal.id, "reject")).proposal.status, "rejected");
  assert.equal((await current()).revision, 1);
});

test("two changes to one skill both land when they touch different lines, and a clash is marked stale", async (t) => {
  const { provider, current, propose } = await withSkill(t);
  const first = await propose("Read the todos.", "Read the open todos.");
  const second = await propose("Send it.", "Post it.");
  const clash = await propose("Read the todos.", "Skip the todos.");
  assert.equal((await provider.reviewLearningProposal(first.id, "approve")).proposal.status, "approved");
  assert.equal((await provider.reviewLearningProposal(second.id, "approve")).proposal.status, "approved");
  assert.equal((await provider.reviewLearningProposal(clash.id, "approve")).proposal.status, "stale");
  const { content } = await current();
  assert.match(content, /Read the open todos\.\n2\. List blockers\.\n3\. Post it\./);
});

test("approving a new skill creates it", async (t) => {
  const { provider } = await withSkill(t);
  const { proposal } = await provider.createLearningProposal({ proposal_type: "creation", proposed_skill: { name: "invoice-check", title: "Invoice check", description: "Checks invoices" }, proposed_content: "---\nname: invoice-check\ndescription: \"Checks invoices\"\n---\n\nCompare totals.\n" });
  await provider.reviewLearningProposal(proposal.id, "approve");
  assert.match((await provider.getWorkspaceSkill("invoice-check")).skill.file.content, /Compare totals\./);
});

test("approvals an older version never saved are saved once, on the next start", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "orbit-lost-approvals-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, "workspace.sqlite");
  const { provider, skill, current } = await withSkill(t, dbPath);
  const { content } = await current();
  const lost = (id, from, to, base = 1) => provider.db.prepare("INSERT INTO learning_proposals (id, status, kind, payload_json, created_at) VALUES (?, 'approved', 'skill_edit', ?, ?)")
    .run(id, JSON.stringify({ proposal_type: "revision", sop_id: skill.id, base_revision: base, proposed_content: content.replace(from, to) }), `2026-12-2${id}`);
  lost("1", "Read the todos.", "Read the open todos.");
  lost("2", "Send it.", "Post it.");
  lost("3", "Send it.", "Mail it.", 7);
  provider.db.exec("DELETE FROM meta WHERE key = 'skill_approvals_finished'");
  provider.close();

  const next = createLocalSqliteWorkspaceProvider({ dbPath });
  t.after(() => next.close());
  const saved = (await next.getWorkspaceSkill(skill.id)).skill.file;
  assert.match(saved.content, /Read the open todos\.\n2\. List blockers\.\n3\. Post it\./);
  assert.equal(saved.revision, 3);
  assert.deepEqual((await next.listLearningProposals("stale")).proposals.map((proposal) => proposal.id), ["3"]);
});

test("a change moves to where its lines went, and gives up when the place is unclear", () => {
  assert.equal(mergeTextChange("a\nb\nc", "a\nB\nc", "new\na\nb\nc"), "new\na\nB\nc");
  assert.equal(mergeTextChange("a\nb\nc", "a\nB\nc", "a\nx\nc"), null);
  assert.equal(mergeTextChange("a\nb", "a\nB", "a\nb"), "a\nB");
});
