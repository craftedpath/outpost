import { parseSkillDocument } from "../plugins/agent-plugins.mjs";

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
