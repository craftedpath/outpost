import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { chatQuotePrompt } from "../../src/chatQuotes.js";

/**
 * Every run gets the same tools. A run started in a folder the user opened
 * (a codebase) adds what needs a repository: the folder as its working
 * directory, the repo's own instructions and skills, commits, and file
 * checkpoints. A run without one works in its own scratch folder.
 */

export const RUN_CONTEXT_LIMIT = 40;
export const REPO_INSTRUCTION_FILES = ["AGENTS.md", "CLAUDE.md", ".cursorrules"];
const REPO_INSTRUCTION_BUDGET = 24_000;

/** Whether the run was started in a codebase folder. The renderer sends that codebase as `request.codebase`. */
export function isFolderRun(request) {
  return Boolean(String(request?.codebase?.id || "").trim());
}

/** Whether the run works on a cloud machine instead of this Mac (`electron/cloud`). */
export function isCloudRun(request) {
  return isFolderRun(request) && request.codebase.worktree?.cloud === true;
}

/** What a thread on its own branch must know: where the main checkout is, and that Outpost does the merge. */
function threadBranchInstruction(worktree) {
  const branch = String(worktree?.branch || "").trim();
  const base = String(worktree?.base || "").trim();
  const repo = String(worktree?.repo || "").trim();
  if (!branch || !base) return "";
  if (worktree.cloud === true) return `This thread has its own branch, ${branch}, started from ${base}. Do not switch branches or merge into ${base} yourself. The user merges from Outpost's Git menu.`;
  return `This thread has its own branch, ${branch}, started from ${base}, in a worktree that is separate from the main checkout${repo ? ` at ${repo}` : ""}. Other threads work in other folders, so read and edit only inside this one. Do not switch branches or merge into ${base} yourself. The user merges from Outpost's Git menu, which commits anything left and then removes this folder.`;
}

/** The folder part of the run harness; empty for a run without a folder. */
export function folderRunInstructions(request, workingDirectory) {
  if (!isFolderRun(request)) return [];
  const folder = String(workingDirectory || request?.workingDirectory || "").trim();
  const name = String(request?.codebase?.name || "").trim();
  return [
    `This thread works in the ${name ? `${name} ` : ""}folder at ${folder || "the selected codebase"}. Search first, then edit in place. Do not describe a patch instead of writing the file. Call load_skill with outpost-coding when you need the full coding procedure.`,
    request?.scheduledRun?.allowGitWrites === true
      ? "This schedule commits and pushes its own work to the current branch when it finishes. Do not create or switch branches, and do not run destructive git commands."
      : "Commit and push only when the user asks, and then do it yourself instead of handing the commit back. Run other git commands yourself when the task needs them, such as git revert to undo a commit, and do not rebuild their effect by hand. Create or switch branches, rewrite history, or discard work only when the user asks.",
    threadBranchInstruction(request?.codebase?.worktree),
    request?.workspaceBinding?.providerId
      ? "This folder is linked to a Project. Keep Todo, Document, and other database work from this thread inside that Project unless the user names another one."
      : "",
    "When you finish work in this folder, explain it in the chat: what changed, why, how you verified it, and what the user should check. A two-sentence wrap-up after a long Activity stack is not enough.",
  ].filter(Boolean);
}

/** The visible transcript as plain text, for a run that cannot resume its own session. */
export function transcriptContext(messages = [], { limit = RUN_CONTEXT_LIMIT } = {}) {
  return messages
    .filter((message) => ["user", "bot", "handoff", "choice"].includes(message.author) && message.text)
    .slice(-Math.max(1, Number(limit) || RUN_CONTEXT_LIMIT))
    .map((message) => `${message.author === "bot" ? "Teammate" : message.author === "user" ? "User" : "Team"}: ${[message.text, message.author === "user" ? chatQuotePrompt(message.quotes) : ""].filter(Boolean).join("\n\n")}`)
    .join("\n");
}

export async function loadRepoInstructions(workingDirectory, { readFileImpl = readFile } = {}) {
  const folder = String(workingDirectory || "").trim();
  if (!folder) return "";
  const chunks = [];
  let used = 0;
  for (const name of REPO_INSTRUCTION_FILES) {
    if (used >= REPO_INSTRUCTION_BUDGET) break;
    try {
      const body = String(await readFileImpl(join(folder, name), "utf8") || "").trim();
      if (!body) continue;
      const slice = body.slice(0, REPO_INSTRUCTION_BUDGET - used);
      chunks.push(`Repository instructions from ${name}:\n${slice}`);
      used += slice.length;
    } catch {
      // Missing instruction files are normal.
    }
  }
  return chunks.join("\n\n");
}
