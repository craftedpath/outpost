import { isAbsolute, relative, resolve, sep } from "node:path";
import { CodeHarnessError } from "./code-errors.mjs";

export { CodeHarnessError } from "./code-errors.mjs";

export const IGNORE_DIR_NAMES = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  ".next",
  "coverage",
  "vendor",
  "__pycache__",
  ".turbo",
  ".output",
  ".cache",
]);

export function resolveHarnessPath(root, target = ".") {
  const rawRoot = String(root || "").trim();
  if (!rawRoot || !isAbsolute(rawRoot)) throw new CodeHarnessError("Choose a codebase folder first.", { code: "NO_CODEBASE" });
  const base = resolve(rawRoot);
  const raw = String(target || ".").trim() || ".";
  const full = resolve(base, raw);
  const rel = relative(base, full);
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new CodeHarnessError(`That path is outside the codebase (${base}).`, { code: "OUTSIDE_CODEBASE" });
  }
  return { root: base, full, relative: rel || "." };
}
