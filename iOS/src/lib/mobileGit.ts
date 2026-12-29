import type { GitDiff, GitFile, GitStatus } from "./types";

export const MAX_DIFF_LINES = 2000;
type Repository = Extract<GitStatus, { git: true }>;
export type GitReview = { branch: string; head: string; files: Record<string, string> };

export function commitPaths(status: Repository, selection: Record<string, string>) {
  const picked = Object.keys(selection);
  return picked.length ? picked : status.files.map(file => file.path);
}

export function reviewToken(diff: GitDiff) {
  return !diff.error && !diff.truncated && diff.patch && diff.patch.split("\n").length <= MAX_DIFF_LINES ? diff.review : undefined;
}

/** Pin every file before confirmation. Explicit picks keep the token from the diff the user saw. */
export async function prepareReview(
  status: Repository, selection: Record<string, string>, read: (file: GitFile) => Promise<GitDiff>,
): Promise<GitReview> {
  const files: Record<string, string> = Object.create(null);
  const picked = Object.keys(selection);
  if (picked.length) {
    if (picked.some(path => !status.files.some(file => file.path === path))) {
      throw new Error("The selection changed. Reopen Changes and select files again.");
    }
    Object.assign(files, selection);
  } else {
    for (const file of status.files) {
      const diff = await read(file);
      const token = reviewToken(diff);
      if (!token) throw new Error(diff.error || `Open Changes to select other files, or commit ${file.path} on your Mac.`);
      files[file.path] = token;
    }
  }
  return { branch: status.branch.name, head: status.head || "", files };
}

/** Older Macs always commit the entire working tree, including on a push request. */
export function checkLegacyStatus(before: Repository, after: GitStatus) {
  if (!after.git || before.head !== after.head || before.branch.name !== after.branch.name ||
    before.branch.ahead !== after.branch.ahead || before.insertions !== after.insertions ||
    before.deletions !== after.deletions || JSON.stringify(before.files) !== JSON.stringify(after.files)) {
    throw new Error("The changes on your Mac have moved. Check them before continuing.");
  }
}
