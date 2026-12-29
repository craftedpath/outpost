/**
 * Pure rules for targeted skill edits. No Node imports, because the renderer
 * loads teammate-tools.mjs, which validates edit_skill arguments with these.
 */

export const MAX_SKILL_EDITS = 20;
const MAX_EDIT_TEXT = 20_000;

export function normalizeSkillEdits(edits) {
  const list = Array.isArray(edits) ? edits : [];
  if (!list.length) throw new Error("Add at least one edit with old_text and new_text.");
  if (list.length > MAX_SKILL_EDITS) throw new Error(`Send at most ${MAX_SKILL_EDITS} edits at once.`);
  return list.map((edit, index) => {
    const oldText = typeof edit?.old_text === "string" ? edit.old_text : typeof edit?.oldText === "string" ? edit.oldText : "";
    const newText = typeof edit?.new_text === "string" ? edit.new_text : typeof edit?.newText === "string" ? edit.newText : null;
    if (!oldText) throw new Error(`Edit ${index + 1} needs old_text copied exactly from the current skill.`);
    if (newText === null) throw new Error(`Edit ${index + 1} needs new_text. Send an empty string to remove the text.`);
    if (oldText.length > MAX_EDIT_TEXT || newText.length > MAX_EDIT_TEXT) throw new Error(`Keep each edit under ${MAX_EDIT_TEXT} characters.`);
    if (oldText === newText) throw new Error(`Edit ${index + 1} does not change anything.`);
    return { oldText, newText };
  });
}

function occurrences(haystack, needle) {
  let count = 0;
  let index = haystack.indexOf(needle);
  while (index >= 0) {
    count += 1;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return count;
}

/** Applies each edit in order. Every old_text must match exactly one place in the text at that point. */
export function applySkillEdits(content, edits) {
  const original = String(content ?? "");
  let next = original;
  normalizeSkillEdits(edits).forEach(({ oldText, newText }, index) => {
    const count = occurrences(next, oldText);
    if (count === 0) throw new Error(`Edit ${index + 1}: old_text was not found in the current skill. Read the skill again and copy the exact text, including line breaks.`);
    if (count > 1) throw new Error(`Edit ${index + 1}: old_text matches ${count} places. Include more of the surrounding text so it matches one.`);
    const at = next.indexOf(oldText);
    next = next.slice(0, at) + newText + next.slice(at + oldText.length);
  });
  if (next === original) throw new Error("These edits do not change the skill.");
  return next;
}

function text(value) {
  return String(value || "").trim();
}

function excerptCorpus(value) {
  return String(value || "").replace(/\s+/g, " ").trim().toLocaleLowerCase();
}

/**
 * Evidence must quote the conversation that prompted the change, so a proposal
 * can always be traced back to what the user actually said.
 */
export function normalizeSkillEvidence(evidence, corpusText, { defaultSource = "user" } = {}) {
  const corpus = excerptCorpus(corpusText);
  const list = Array.isArray(evidence) ? evidence : [];
  if (!list.length) throw new Error("Quote at least one line from this conversation as evidence.");
  if (list.length > 8) throw new Error("Quote at most eight lines as evidence.");
  return list.map((item) => {
    const excerpt = text(item?.excerpt);
    if (!excerpt || !corpus.includes(excerptCorpus(excerpt))) throw new Error("Evidence excerpts must quote the conversation exactly.");
    const type = ["correction", "outcome", "preference"].includes(item?.type) ? item.type : "correction";
    const source = ["user", "teammate", "run"].includes(item?.source) ? item.source : defaultSource;
    return { type, source, excerpt: excerpt.slice(0, 1000) };
  });
}
