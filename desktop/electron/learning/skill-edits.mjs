import { createHash, randomUUID } from "node:crypto";
import { chmod, readFile, realpath, rename, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, isAbsolute, join, relative, sep } from "node:path";
import { outpostHomePath } from "../outpost-home.mjs";
import { parseSkillDocument } from "../plugins/agent-plugins.mjs";
import { clearFederatedPluginCache } from "../plugins/federated-sources.mjs";
import { applySkillEdits } from "./skill-edit-rules.mjs";

export { applySkillEdits, MAX_SKILL_EDITS, normalizeSkillEdits, normalizeSkillEvidence } from "./skill-edit-rules.mjs";

const MAX_PENDING_PREVIEW = 6_000;

/**
 * Targeted skill edits, shared by the agent working in a thread (edit_skill)
 * and the post-run learning reviewer. Each edit replaces one exact span, so
 * unrelated instructions survive and the diff the user approves is small.
 *
 * Two kinds of skill can change:
 * - Outpost workspace skills (Laravel). Proposals go through the workspace
 *   learning-proposal API; explicit updates save a new revision.
 * - Skills in the user's own plugins under ~/.outpost/plugins. These are local
 *   files, so proposals live in the chat message and approval writes the
 *   SKILL.md in place after checking it has not changed since.
 * Bundled, .agents, and other clients' skills are read-only.
 */

export function skillContentHash(content) {
  return createHash("sha256").update(String(content ?? "")).digest("hex");
}

function frontmatterDescription(content) {
  const block = String(content || "").match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const raw = block?.[1].match(/^description:\s*(.+)$/m)?.[1].trim() || "";
  if (raw.startsWith("\"")) {
    try { return String(JSON.parse(raw)); } catch { /* fall through to the plain parser */ }
  }
  return "";
}

/** The edited SKILL.md must still parse and keep its name. */
export function assertEditedSkillDocument(content, expectedName) {
  const parsed = parseSkillDocument(String(content || ""), expectedName);
  if (parsed.name !== expectedName) throw new Error("Edits cannot rename a skill. Keep the frontmatter name unchanged.");
  return { ...parsed, description: frontmatterDescription(content) || parsed.description };
}

function workspaceHeading(name) {
  return String(name || "").split("-").filter(Boolean).map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()).join(" ");
}

/** Outpost adds `# Title` above a workspace skill's instructions on save, so the saved body must not repeat it. */
export function workspaceInstructionsFrom(parsed, name) {
  const body = String(parsed.instructions || "");
  const heading = body.match(/^#\s+(.+?)\s*(?:\r?\n|$)/);
  if (heading && heading[1].trim().toLowerCase() === workspaceHeading(name).toLowerCase()) return body.slice(heading[0].length).trim();
  return body.trim();
}

function inside(root, candidate) {
  const path = relative(root, candidate);
  return path !== "" && !path.startsWith(`..${sep}`) && path !== ".." && !isAbsolute(path);
}

async function resolvedPath(path) {
  try {
    return await realpath(path);
  } catch {
    return "";
  }
}

async function writeInPlace(file, content) {
  const info = await stat(file);
  const temporary = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 10)}.tmp`;
  await writeFile(temporary, content, { encoding: "utf8", mode: info.mode & 0o777 });
  await chmod(temporary, info.mode & 0o777);
  await rename(temporary, file);
}

function text(value) {
  return String(value || "").trim();
}

export function createSkillEditor({
  registry = null,
  skillAuthor = null,
  pluginsRoot = outpostHomePath(homedir(), "plugins"),
  now = () => new Date(),
  makeId = randomUUID,
} = {}) {
  /** Pending local proposals by SKILL.md path, so a later correction refines the same card. */
  const localPending = new Map();

  async function localFile(entry = {}) {
    const file = typeof entry.file === "string" ? entry.file : "";
    if (!file || basename(file) !== "SKILL.md") return "";
    const [root, real] = await Promise.all([resolvedPath(pluginsRoot), resolvedPath(file)]);
    return root && real && inside(root, real) ? real : "";
  }

  /** Where an edit to this catalog skill would go, or why it cannot change. */
  async function target(entry = {}) {
    const name = text(entry.name);
    if (entry.serverBacked) {
      if (entry.archivable === true && entry.workspaceSkillId && entry.providerId) return { kind: "workspace", name };
      return { kind: "", name, reason: `“${name}” is a bundled Outpost skill and cannot be changed.` };
    }
    const file = await localFile(entry);
    if (file) return { kind: "local", name, file };
    const source = text(entry.sourceLabel || entry.pluginName) || "an external source";
    return { kind: "", name, reason: `“${name}” comes from ${source} and is read-only in Outpost. Only Outpost workspace skills and plugins in ~/.outpost/plugins can be edited.` };
  }

  async function read(entry = {}) {
    const resolved = await target(entry);
    if (!resolved.kind) throw new Error(resolved.reason);
    if (resolved.kind === "workspace") {
      if (!registry?.getWorkspaceSkill) throw new Error("Connect an Outpost workspace to change workspace skills.");
      const { skill } = await registry.getWorkspaceSkill({ providerId: entry.providerId, skillId: entry.workspaceSkillId });
      if (typeof skill?.file?.content !== "string") throw new Error(`Outpost could not read “${resolved.name}”.`);
      return { ...resolved, entry, skill, content: skill.file.content, revision: Number(skill.file.revision) || 1, fileId: skill.file.id };
    }
    const content = await readFile(resolved.file, "utf8");
    return { ...resolved, entry, content, hash: skillContentHash(content) };
  }

  async function pendingWorkspaceProposal(current) {
    if (!registry?.listLearningProposals) return null;
    const { proposals = [] } = await registry.listLearningProposals({ providerId: current.entry.providerId, status: "pending" });
    return proposals.find((proposal) => proposal?.proposal_type === "revision"
      && String(proposal.skill?.id || "") === String(current.entry.workspaceSkillId)
      && Number(proposal.base_revision) === current.revision) || null;
  }

  /** Applies edits to the pending draft when one exists, so corrections stack instead of competing. */
  function editsOnBase(base, published, edits, pendingLabel) {
    try {
      return applySkillEdits(base, edits);
    } catch (error) {
      if (base === published) throw error;
      throw new Error(`${error.message} A pending proposal already changes this skill, so edit its draft. ${pendingLabel}:\n${String(base).slice(0, MAX_PENDING_PREVIEW)}`);
    }
  }

  return {
    target,
    read,

    /** Saves edits the user explicitly asked for. Returns the before-and-after contents for the chat notice. */
    async apply({ entry, edits } = {}) {
      const current = await read(entry);
      const proposed = applySkillEdits(current.content, edits);
      const parsed = assertEditedSkillDocument(proposed, current.name);
      if (current.kind === "workspace") {
        if (!skillAuthor?.saveSkill) throw new Error("Workspace skill saving is unavailable in this runtime.");
        const saved = await skillAuthor.saveSkill({
          name: current.name,
          description: parsed.description,
          instructions: workspaceInstructionsFrom(parsed, current.name),
          always_apply: parsed.alwaysApply,
        }, { replace: true, existingSkill: entry });
        return { ...saved, kind: "skill", replaced: true };
      }
      const latest = await readFile(current.file, "utf8");
      if (skillContentHash(latest) !== current.hash) throw new Error(`“${current.name}” changed while it was being edited. Read it again and retry.`);
      await writeInPlace(current.file, proposed);
      clearFederatedPluginCache();
      localPending.delete(current.file);
      return {
        kind: "skill",
        name: current.name,
        description: parsed.description,
        replaced: true,
        root: current.file,
        skills: [],
        changes: { original_content: current.content, proposed_content: proposed },
      };
    },

    /** Stages edits for the user to approve in the chat where the lesson came up. */
    async propose({ entry, edits, summary, rationale, evidence, source = {} } = {}) {
      const current = await read(entry);
      const cleanSummary = text(summary).slice(0, 160);
      const cleanRationale = text(rationale).slice(0, 2000);
      if (!cleanSummary) throw new Error("Add a one-line summary of the change.");
      if (!cleanRationale) throw new Error("Explain why the skill should change.");

      if (current.kind === "workspace") {
        if (!registry?.createLearningProposal) throw new Error("Connect an Outpost workspace to propose workspace skill changes.");
        const pending = await pendingWorkspaceProposal(current);
        const base = typeof pending?.proposed_content === "string" ? pending.proposed_content : current.content;
        const proposed = editsOnBase(base, current.content, edits, "Pending draft");
        assertEditedSkillDocument(proposed, current.name);
        if (proposed.trim() === current.content.trim()) throw new Error("These edits leave the skill unchanged.");
        const result = await registry.createLearningProposal({
          providerId: entry.providerId,
          attributes: {
            ...(pending?.id ? { pending_proposal_id: pending.id } : {}),
            proposal_type: "revision",
            sop_id: entry.workspaceSkillId,
            file_id: current.fileId,
            base_revision: current.revision,
            source_run_id: text(source.runId) || `run-${makeId()}`,
            source_teammate_id: text(source.botId) || null,
            source_teammate_name: text(source.botName).slice(0, 80) || null,
            summary: cleanSummary,
            rationale: cleanRationale,
            proposed_content: proposed,
            evidence,
          },
        });
        return { ...result.proposal, refined: Boolean(pending?.id) };
      }

      const pending = localPending.get(current.file);
      const stacked = pending?.status === "pending" && pending.file?.base_hash === current.hash;
      const base = stacked ? pending.proposed_content : current.content;
      const proposed = editsOnBase(base, current.content, edits, "Pending draft");
      const parsed = assertEditedSkillDocument(proposed, current.name);
      const timestamp = now().toISOString();
      const proposal = {
        id: stacked ? pending.id : `local-${makeId()}`,
        provider_id: "local",
        local: true,
        proposal_type: "revision",
        skill: { id: null, name: current.name, title: current.name, description: parsed.description, plugin: text(entry.pluginName) || null },
        file: { path: current.file, base_hash: current.hash },
        source: {
          run_id: text(source.runId) || null,
          teammate_id: text(source.botId) || null,
          teammate_name: text(source.botName) || null,
        },
        summary: cleanSummary,
        rationale: cleanRationale,
        evidence: stacked ? [...(pending.evidence || []), ...evidence].slice(-8) : evidence,
        original_content: current.content,
        proposed_content: proposed,
        status: "pending",
        created_at: stacked ? pending.created_at : timestamp,
        updated_at: timestamp,
        refined: stacked,
      };
      localPending.set(current.file, proposal);
      return proposal;
    },

    /**
     * Approves or skips a local proposal. The renderer sends back the proposal
     * from the chat, so the file path and contents are checked again here.
     */
    async reviewLocalProposal(proposal = {}, decision = "") {
      if (!["approve", "reject"].includes(decision)) throw new Error("Choose approve or reject.");
      if (proposal?.provider_id !== "local" || proposal.status !== "pending") throw new Error("This skill change is no longer pending.");
      const file = await localFile({ file: proposal.file?.path });
      if (!file) throw new Error("Outpost can only change skills in your own plugins under ~/.outpost/plugins.");
      const reviewedAt = now().toISOString();
      const settle = (status, extra = {}) => {
        if (localPending.get(file)?.id === proposal.id) localPending.delete(file);
        return { ...proposal, ...extra, status, reviewed_at: reviewedAt, updated_at: reviewedAt };
      };
      if (decision === "reject") return settle("rejected");
      const name = text(proposal.skill?.name);
      const proposed = String(proposal.proposed_content ?? "");
      assertEditedSkillDocument(proposed, name);
      const latest = await readFile(file, "utf8");
      if (latest === proposed) return settle("approved");
      if (skillContentHash(latest) !== proposal.file?.base_hash) return settle("stale");
      await writeInPlace(file, proposed);
      clearFederatedPluginCache();
      return settle("approved");
    },
  };
}
