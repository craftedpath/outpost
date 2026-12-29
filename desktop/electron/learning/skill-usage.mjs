import { basename, dirname } from "node:path";

const EDIT_EVENT_TYPES = new Set(["workspace.learning.proposal.created", "workspace.skill.updated", "workspace.skill.created"]);

/**
 * Records which skills a run actually used, so the post-run reviewer starts
 * from the skill that owns the lesson instead of guessing from the catalog.
 *
 * A skill counts as used when the user selected or named it (a loaded skill
 * audit), the agent called load_skill, or the agent read its SKILL.md. Pi and
 * Claude Code both surface reads as activity with a filePath; workspace skills
 * are materialized under a folder named after the skill. Always-apply policy
 * skills load on every run and say nothing about this one, so they are left out.
 */
export function createSkillUsageTracker({ skillLibrary = [], skillAudits = [] } = {}) {
  const library = (Array.isArray(skillLibrary) ? skillLibrary : []).filter((skill) => skill?.name);
  const alwaysApplies = new Set(library.filter((skill) => skill.alwaysApply).map((skill) => skill.name));
  const used = new Map();
  let edited = false;
  let noUpdate = false;

  function add(name, via) {
    const skill = library.find((item) => item.name === name);
    if (!skill || alwaysApplies.has(skill.name) || used.has(skill.name)) return;
    used.set(skill.name, { name: skill.name, via });
  }

  function skillForFile(filePath) {
    const file = String(filePath || "");
    if (basename(file) !== "SKILL.md") return "";
    const root = dirname(file);
    const exact = library.find((skill) => skill.file === file || skill.root === root);
    if (exact) return exact.name;
    return library.find((skill) => skill.name === basename(root))?.name || "";
  }

  for (const audit of Array.isArray(skillAudits) ? skillAudits : []) {
    if (audit?.status === "loaded" && audit.selection !== "always") add(audit.name, audit.selection || "selected");
  }

  return {
    observe(payload = {}) {
      if (EDIT_EVENT_TYPES.has(payload.type)) edited = true;
      if (payload.type === "workspace.learning.feedback.reviewed" && payload.decision?.status === "no_update") noUpdate = true;
      if (payload.type !== "activity" || !payload.activity) return;
      const activity = payload.activity;
      if (activity.status === "failed") return;
      if (activity.label === "Loaded skill" && activity.detail) add(String(activity.detail), "load_skill");
      const fromFile = skillForFile(activity.filePath);
      if (fromFile) add(fromFile, "read");
    },
    /** Skill names in the order the run first used them. */
    usedSkills() {
      return [...used.keys()];
    },
    /** A deliberate no-update decision is as final as a saved or proposed edit. */
    learningHandled() {
      return edited || noUpdate;
    },
    /** True once the run itself saved or proposed a skill change. */
    editedSkill() {
      return edited;
    },
  };
}
