export const COMMIT_MESSAGE_MAX_LENGTH = 72;
export const COMMIT_MESSAGE_DIFF_CHARS = 6000;

export const COMMIT_MESSAGE_INSTRUCTIONS = [
  "Write a git commit subject for the working-tree changes.",
  "Return only the subject line.",
  "Use the imperative mood.",
  "No quotes, no emoji, no trailing punctuation, and no Conventional Commit prefix unless it is clearly useful.",
  "Aim for about 50 characters and never more than 72.",
].join(" ");

import { migrateProviderId } from "../electron/ai/pi-providers.mjs";

export function resolveCommitMessageRuntime(status = {}) {
  const providerId = migrateProviderId(status.providerId || "");
  const model = String(status.model || "").trim();
  if (providerId && model) return { providerId, model };
  return null;
}

export function sanitizeCommitMessage(value = "") {
  const cleaned = String(value || "")
    .replace(/```[\s\S]*?```/g, " ")
    .split(/\r?\n/)[0]
    .replace(/^["'`“”‘’]+|["'`“”‘’]+$/g, "")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "")
    .replace(/^(?:commit(?:\s+message)?|subject)\s*[:\-]\s*/i, "")
    .replace(/\s+/g, " ")
    .replace(/[.?!,:;]+$/g, "")
    .trim();
  if (!cleaned) return "";
  if (cleaned.length <= COMMIT_MESSAGE_MAX_LENGTH) return cleaned;
  const clipped = cleaned.slice(0, COMMIT_MESSAGE_MAX_LENGTH + 1);
  const atWord = clipped.lastIndexOf(" ");
  return (atWord >= 24 ? clipped.slice(0, atWord) : cleaned.slice(0, COMMIT_MESSAGE_MAX_LENGTH)).trim();
}

export function fallbackCommitMessage(files = []) {
  const paths = files.map((file) => String(file?.path || "").trim()).filter(Boolean);
  if (!paths.length) return "";
  if (paths.length === 1) return `Update ${paths[0]}`;
  return `Update ${paths[0]} and ${paths.length - 1} other files`;
}

export function commitMessagePrompt({ files = [], patch = "" } = {}) {
  const list = files
    .map((file) => `${file.status || "modified"} ${file.path}`.trim())
    .filter((line) => line.length > 1)
    .join("\n");
  const diff = String(patch || "").slice(0, COMMIT_MESSAGE_DIFF_CHARS);
  return [`Changed files:`, list || "(none listed)", diff ? `\nDiff:\n${diff}` : ""].filter(Boolean).join("\n");
}
