import { assertEditedSkillDocument } from "../learning/skill-document.mjs";
import { mergeTextChange } from "../learning/text-merge.mjs";

const MAX_EVIDENCE = 8;
const UNSAVED_APPROVALS_KEY = "skill_approvals_finished";
const DECISIONS = { approve: "approved", approved: "approved", reject: "rejected", rejected: "rejected", dismiss: "rejected", dismissed: "rejected" };

function parse(value) {
  try {
    return JSON.parse(value) || {};
  } catch {
    return {};
  }
}

const text = (value) => String(value ?? "").trim();

/**
 * Skill changes waiting for the user's yes or no. A proposal keeps the text it started from, so the
 * card can show the exact change and approval can tell whether the skill moved on since. Approval is
 * only ever recorded together with the saved skill.
 */
export function createLearningProposalStore(db, { providerId, newId, now, createSkill }) {
  const rowById = (id) => db.prepare("SELECT * FROM learning_proposals WHERE id = ?").get(String(id || ""));
  const skillById = (id) => (id ? db.prepare("SELECT * FROM skills WHERE id = ?").get(id) : null);

  function skillFor(attributes) {
    const id = attributes.sop_id || attributes.skill_id || attributes.skillId || attributes.skill?.id;
    const name = attributes.skill_name || attributes.skillName || attributes.skill?.name;
    return skillById(id) || (name ? db.prepare("SELECT * FROM skills WHERE name = ?").get(name) : null) || null;
  }

  function toProposal(row) {
    const payload = parse(row.payload_json);
    const creation = payload.proposal_type === "creation";
    const skill = creation ? null : skillFor({ ...payload, skill_id: row.skill_id || payload.sop_id, skill_name: row.skill_name });
    const proposed = payload.proposed_skill || {};
    const name = skill?.name || proposed.name || row.skill_name || "";
    return {
      ...payload,
      id: row.id,
      provider_id: providerId,
      status: row.status === "dismissed" ? "rejected" : row.status,
      proposal_type: creation ? "creation" : "revision",
      kind: row.kind,
      skill_id: skill?.id || row.skill_id || null,
      skill_name: name,
      skill: { id: skill?.id || row.skill_id || null, name, title: proposed.title || name, description: skill?.description || proposed.description || "" },
      source: payload.source || {
        run_id: payload.source_run_id || null,
        teammate_id: payload.source_teammate_id || null,
        teammate_name: payload.source_teammate_name || null,
      },
      original_content: payload.original_content ?? (creation ? "" : skill?.content ?? ""),
      created_at: row.created_at,
      updated_at: payload.updated_at || row.reviewed_at || row.created_at,
      reviewed_at: row.reviewed_at || null,
    };
  }

  function settle(row, status) {
    db.prepare("UPDATE learning_proposals SET status = ?, reviewed_at = ? WHERE id = ?").run(status, now(), row.id);
    return toProposal(rowById(row.id));
  }

  /** Saves an approved change to an existing skill. Returns false when it no longer fits the skill's text. */
  function saveRevision(row) {
    const proposal = toProposal(row);
    const skill = skillById(proposal.skill_id);
    if (!skill || skill.archived_at) return false;
    const unchanged = !proposal.base_revision || Number(proposal.base_revision) === skill.revision;
    const content = unchanged ? proposal.proposed_content : mergeTextChange(proposal.original_content, proposal.proposed_content, skill.content);
    if (!text(content)) return false;
    if (content === skill.content) return true;
    const parsed = assertEditedSkillDocument(content, skill.name);
    db.prepare(`
      UPDATE skills
      SET description = ?, instructions = ?, always_apply = ?, content = ?, revision = revision + 1, updated_at = ?
      WHERE id = ?
    `).run(parsed.description, parsed.instructions, parsed.alwaysApply ? 1 : 0, content, now(), skill.id);
    return true;
  }

  return {
    list(status = "pending") {
      const wanted = status === "rejected" ? ["rejected", "dismissed"] : [status, status];
      const rows = status === "all"
        ? db.prepare("SELECT * FROM learning_proposals ORDER BY created_at DESC LIMIT 100").all()
        : db.prepare("SELECT * FROM learning_proposals WHERE status IN (?, ?) ORDER BY created_at DESC LIMIT 100").all(...wanted);
      return { proposals: rows.map(toProposal) };
    },

    create(attributes = {}) {
      const { pending_proposal_id: pendingId, ...payload } = attributes;
      const at = now();
      const content = String(payload.proposed_content ?? "");
      const kind = String(payload.kind || "skill_edit");
      if (payload.proposal_type === "creation") {
        const name = text(payload.proposed_skill?.name);
        assertEditedSkillDocument(content, name);
        if (db.prepare("SELECT 1 FROM skills WHERE name = ? AND archived_at IS NULL").get(name)) throw new Error(`A skill named "${name}" already exists. Propose an edit to it instead.`);
        const id = newId();
        db.prepare("INSERT INTO learning_proposals (id, status, kind, skill_id, skill_name, payload_json, created_at) VALUES (?, 'pending', ?, NULL, ?, ?, ?)")
          .run(id, kind, name, JSON.stringify({ ...payload, updated_at: at }), at);
        return { proposal: toProposal(rowById(id)) };
      }

      const skill = skillFor(payload);
      if (!skill || skill.archived_at) throw new Error("The skill this change is for no longer exists.");
      if (payload.base_revision && Number(payload.base_revision) !== skill.revision) throw new Error(`"${skill.name}" changed since it was read. Read it again before proposing a change.`);
      assertEditedSkillDocument(content, skill.name);
      const pending = pendingId ? rowById(pendingId) : null;
      const refined = pending?.status === "pending" && pending.skill_id === skill.id;
      const id = refined ? pending.id : newId();
      const earlier = refined ? parse(pending.payload_json).evidence || [] : [];
      const next = JSON.stringify({
        ...payload,
        proposal_type: "revision",
        base_revision: skill.revision,
        original_content: skill.content,
        evidence: [...earlier, ...(Array.isArray(payload.evidence) ? payload.evidence : [])].slice(-MAX_EVIDENCE),
        updated_at: at,
      });
      if (refined) db.prepare("UPDATE learning_proposals SET payload_json = ? WHERE id = ?").run(next, id);
      else {
        db.prepare("INSERT INTO learning_proposals (id, status, kind, skill_id, skill_name, payload_json, created_at) VALUES (?, 'pending', ?, ?, ?, ?, ?)")
          .run(id, kind, skill.id, skill.name, next, at);
      }
      return { proposal: toProposal(rowById(id)) };
    },

    async review(id, decision) {
      const row = rowById(id);
      if (!row) throw new Error("Learning proposal not found.");
      const status = DECISIONS[text(decision).toLowerCase()];
      if (!status) throw new Error(`Unsupported proposal decision "${decision}".`);
      if (row.status !== "pending") throw new Error("This skill change is no longer pending.");
      if (status === "rejected") return { proposal: settle(row, status) };
      const proposal = toProposal(row);
      if (proposal.proposal_type === "creation") {
        const parsed = assertEditedSkillDocument(proposal.proposed_content, proposal.skill_name);
        await createSkill({ name: parsed.name, description: parsed.description, instructions: parsed.instructions, always_apply: parsed.alwaysApply });
        return { proposal: settle(row, status) };
      }
      return { proposal: settle(row, saveRevision(row) ? status : "stale") };
    },

    /**
     * Until 0.23.0 approving a proposal recorded the approval but never changed the skill. This saves
     * those approvals once, and marks any that no longer fit as stale.
     */
    finishUnsavedApprovals() {
      if (db.prepare("SELECT 1 FROM meta WHERE key = ?").get(UNSAVED_APPROVALS_KEY)) return;
      const rows = db.prepare("SELECT * FROM learning_proposals WHERE status = 'approved' AND skill_id IS NULL ORDER BY created_at").all()
        .map((row) => ({ row, payload: parse(row.payload_json) }))
        .filter(({ payload }) => payload.proposal_type === "revision" && payload.sop_id && payload.base_revision);
      // Every lost change started from the text its skill still has, unless the skill was edited later.
      const originals = new Map(rows.map(({ payload }) => [payload.sop_id, skillById(payload.sop_id)]));
      for (const { row, payload } of rows) {
        const skill = originals.get(payload.sop_id);
        const known = skill && Number(payload.base_revision) === skill.revision;
        db.prepare("UPDATE learning_proposals SET skill_id = ?, skill_name = ?, payload_json = ? WHERE id = ?")
          .run(payload.sop_id, skill?.name || "", JSON.stringify(known ? { ...payload, original_content: skill.content } : payload), row.id);
        let saved = false;
        try {
          saved = Boolean(known) && saveRevision(rowById(row.id));
        } catch { /* an unreadable change is stale */ }
        if (!saved) db.prepare("UPDATE learning_proposals SET status = 'stale' WHERE id = ?").run(row.id);
      }
      db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)").run(UNSAVED_APPROVALS_KEY, now());
    },
  };
}
