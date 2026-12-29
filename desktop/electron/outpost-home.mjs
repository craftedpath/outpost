import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { currentToolText } from "../src/appIdentity.js";

/**
 * Outpost's own folder in the user's home, for plugins and thread worktrees.
 * It was `~/.orbit` until version 0.17.
 */
export const OUTPOST_HOME = ".outpost";
export const FORMER_HOME = ".orbit";

const NAMES_MARKER = ".renamed-from-orbit";
/** Git and saved Claude Code sessions both know a worktree by its real path, so existing ones stay where they are. */
const STAYS = new Set(["worktrees", ".DS_Store"]);
const SKIPPED_FOLDERS = new Set(["node_modules", "venv", "__pycache__"]);

/** A folder inside Outpost's home. Until the packaged app has moved it, the former one is used. */
export function outpostHomePath(home, child) {
  const current = join(home, OUTPOST_HOME, child);
  if (existsSync(current)) return current;
  const former = join(home, FORMER_HOME, child);
  return existsSync(former) ? former : current;
}

/**
 * The path a plugin or skill id is built from. Sign-ins, schedules and
 * allow-lists are saved under ids that hold the former folder, so ids keep it.
 */
export function savedIdPath(root) {
  return String(root || "")
    .replace(/([\\/])\.outpost(?=[\\/](?:plugins|skills)[\\/])/, "$1.orbit")
    .replace(/([\\/]\.orbit[\\/]skills[\\/])outpost-/, "$1orbit-");
}

function kind(path) {
  try {
    const stats = lstatSync(path);
    return stats.isSymbolicLink() ? "link" : stats.isDirectory() ? "folder" : "file";
  } catch {
    return "";
  }
}

function writeAtomic(path, text, mode) {
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, text, { encoding: "utf8", mode });
  renameSync(temporary, path);
}

function renameInDocuments(folder) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || SKIPPED_FOLDERS.has(entry.name)) continue;
    const path = join(folder, entry.name);
    if (entry.isDirectory()) renameInDocuments(path);
    else if (entry.isFile() && entry.name.endsWith(".md")) {
      const text = readFileSync(path, "utf8");
      const next = currentToolText(text);
      if (next !== text) writeAtomic(path, next, lstatSync(path).mode);
    }
  }
}

/**
 * Moves `~/.orbit` to `~/.outpost`, one entry at a time, leaving a link at
 * each old path so saved paths, scripts and virtual environments still work.
 * Then renames tools and built-in skills in the user's plugin documents once.
 * Nothing is ever overwritten or deleted, and a failed entry is retried on the
 * next launch.
 *
 * @returns {{moved: string[], kept: string[]}}
 */
export function migrateOutpostHome({ home, warn = console.warn } = {}) {
  const former = join(home, FORMER_HOME);
  const current = join(home, OUTPOST_HOME);
  const moved = [];
  const kept = [];
  if (kind(former) === "folder") {
    mkdirSync(current, { recursive: true });
    for (const name of readdirSync(former)) {
      const from = join(former, name);
      const to = join(current, name);
      if (STAYS.has(name) || kind(from) === "link") continue;
      if (kind(to)) {
        kept.push(name);
        warn(`Outpost left ${from} in place because ${to} already exists.`);
        continue;
      }
      try {
        renameSync(from, to);
        moved.push(name);
        symlinkSync(to, from);
      } catch (error) {
        warn(`Outpost could not finish moving ${from}:`, error.message);
      }
    }
  }
  const plugins = join(current, "plugins");
  const marker = join(current, NAMES_MARKER);
  if (kind(plugins) === "folder" && !existsSync(marker)) {
    try {
      renameInDocuments(plugins);
      writeFileSync(marker, `${new Date().toISOString()}\n`);
    } catch (error) {
      warn("Outpost could not rename its tools in your plugins:", error.message);
    }
  }
  return { moved, kept };
}
