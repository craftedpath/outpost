import { existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * One-time migration for the rename of artifacts to canvases (Nov 2026).
 *
 * Chats saved before the rename hold canvas cards as `{ author: "artifact",
 * artifact: { ..., canvas: { id, fileName } } }`, code panes as `artifactId`,
 * and tool history as `present_artifact`. Canvas sources import from
 * `orbit/artifact`, publications live in `artifact-publications.json`, and the
 * user's own skills call the old tool names. Each step is idempotent, and the
 * chat-state step leaves a marker so the large state folder is read only once.
 */

const STATE_MARKER = ".canvas-rename-v1";
const SUPPORT_MARKER = ".canvas-rename-v1";

const TOOL_NAMES = {
  present_artifact: "present_canvas",
  get_artifact: "get_canvas",
  list_artifacts: "list_canvases",
  publish_artifact: "publish_canvas",
  unpublish_artifact: "unpublish_canvas",
  delete_artifact: "delete_canvas",
  add_artifact_to_project: "add_canvas_to_project",
};
const TOOL_PREFIXES = ["", "mcp__orbit_workspace__", "mcp__orbit__"];
const VALUE_RENAMES = new Map([
  ["artifact", "canvas"],
  ["artifacts", "canvases"],
  ["present-artifact", "present-canvas"],
  ...TOOL_PREFIXES.flatMap((prefix) => Object.entries(TOOL_NAMES).map(([from, to]) => [`${prefix}${from}`, `${prefix}${to}`])),
]);
const TOOL_NAME_PATTERN = new RegExp(`\\b(${Object.keys(TOOL_NAMES).join("|")})\\b`, "g");

function renameWord(text) {
  return text
    .replace(/ARTIFACTS|Artifacts|artifacts|ARTIFACT|Artifact|artifact/g, (match) => ({
      artifacts: "canvases", Artifacts: "Canvases", ARTIFACTS: "CANVASES",
      artifact: "canvas", Artifact: "Canvas", ARTIFACT: "CANVAS",
    })[match]);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Renames artifact keys and enum-like values in saved chat state. Message text is left alone. */
export function migrateStateValue(value) {
  if (Array.isArray(value)) return value.map(migrateStateValue);
  if (typeof value === "string") return VALUE_RENAMES.get(value) ?? value;
  if (!isPlainObject(value)) return value;
  const source = { ...value };
  // A storage id saved next to the old card id keeps its meaning as the file id.
  if ("artifactId" in source && "canvasId" in source) {
    source.fileId = source.canvasId;
    delete source.canvasId;
  }
  const workItem = source.type === "artifact";
  const output = {};
  for (const [key, entry] of Object.entries(source)) {
    const nextKey = /artifact/i.test(key) ? renameWord(key) : key;
    let next = migrateStateValue(entry);
    if (key === "artifact" && isPlainObject(next) && "canvas" in next && !("file" in next)) {
      const { canvas, ...rest } = next;
      next = { ...rest, file: canvas };
    }
    if (workItem && key === "id" && typeof entry === "string" && entry.startsWith("artifact-")) next = `canvas-${entry.slice("artifact-".length)}`;
    output[nextKey] = next;
  }
  return output;
}

function writeAtomic(path, text) {
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, text, { encoding: "utf8", mode: 0o600 });
  renameSync(temporary, path);
}

async function writeAtomicAsync(path, text) {
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, text, { encoding: "utf8", mode: 0o600 });
  await rename(temporary, path);
}

function migrateJsonText(text, jsonLines) {
  if (!/artifact/.test(text)) return text;
  if (!jsonLines) return JSON.stringify(migrateStateValue(JSON.parse(text)));
  return text.split("\n").map((line) => (line.trim() && /artifact/.test(line) ? JSON.stringify(migrateStateValue(JSON.parse(line))) : line)).join("\n");
}

/** Rewrites the chat-state folder (core.json and chunk files). Runs inside the state worker before its first read. */
export async function migrateWorkspaceStateDirectory(directory) {
  if (!existsSync(directory) || existsSync(join(directory, STATE_MARKER))) return { migrated: 0 };
  let migrated = 0;
  let failed = 0;
  for (const name of await readdir(directory)) {
    if (!/\.(json|jsonl)$/.test(name)) continue;
    const path = join(directory, name);
    try {
      const text = await readFile(path, "utf8");
      const next = migrateJsonText(text, name.endsWith(".jsonl"));
      if (next !== text) {
        await writeAtomicAsync(path, next);
        migrated += 1;
      }
    } catch (error) {
      failed += 1;
      console.warn(`Outpost could not migrate ${name} to canvases:`, error.message);
    }
  }
  // A failed file is retried on the next launch; the marker only records a clean pass.
  if (!failed) await writeFile(join(directory, STATE_MARKER), `${new Date().toISOString()}\n`);
  return { migrated, failed };
}

function migratePublications(userData) {
  const from = join(userData, "artifact-publications.json");
  const to = join(userData, "canvas-publications.json");
  if (!existsSync(from)) return;
  if (!existsSync(to)) {
    const record = JSON.parse(readFileSync(from, "utf8"));
    writeAtomic(to, JSON.stringify(migrateStateValue(record), null, 2));
  }
  rmSync(from, { force: true });
}

function migrateCanvasSources(canvasesDir) {
  if (!existsSync(canvasesDir)) return;
  rmSync(join(canvasesDir, "orbit-artifact.d.ts"), { force: true });
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (name === "tsconfig.json") {
        const text = readFileSync(path, "utf8");
        const next = text.replace(/orbit\/artifact/g, "orbit/canvas").replace(/orbit-artifact\.d\.ts/g, "orbit-canvas.d.ts");
        if (next !== text) writeAtomic(path, next);
      } else if (name.endsWith(".tsx")) {
        const text = readFileSync(path, "utf8");
        const next = text.replace(/(["'])orbit\/artifact\1/g, "$1orbit/canvas$1");
        if (next !== text) writeAtomic(path, next);
      }
    }
  };
  walk(canvasesDir);
}

function migratePluginSkills(pluginsDir) {
  if (!existsSync(pluginsDir)) return;
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules" || name.startsWith(".")) continue;
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(md|tsx|ts|jsx|js|json)$/.test(name)) {
        const text = readFileSync(path, "utf8");
        const next = text
          .replace(TOOL_NAME_PATTERN, (match) => TOOL_NAMES[match])
          .replace(/(["'`])orbit\/artifact\1/g, "$1orbit/canvas$1")
          .replace(/\bpresent-artifact\b/g, "present-canvas");
        if (next !== text) writeAtomic(path, next);
      }
    }
  };
  walk(pluginsDir);
}

/**
 * Renames the small support files: publications, saved canvas sources, the
 * legacy orbit-state.json, and tool names in the user's own plugin skills.
 */
export function migrateCanvasSupportFiles({ userData, pluginsDir }) {
  if (existsSync(join(userData, SUPPORT_MARKER))) return;
  const steps = [
    () => migratePublications(userData),
    () => migrateCanvasSources(join(userData, "canvases")),
    () => {
      const path = join(userData, "orbit-state.json");
      if (!existsSync(path)) return;
      const text = readFileSync(path, "utf8");
      const next = migrateJsonText(text, false);
      if (next !== text) writeAtomic(path, next);
    },
    () => migratePluginSkills(pluginsDir),
  ];
  let failed = 0;
  for (const step of steps) {
    try { step(); } catch (error) {
      failed += 1;
      console.warn("Outpost could not finish the canvas rename migration:", error.message);
    }
  }
  if (!failed) writeFileSync(join(userData, SUPPORT_MARKER), `${new Date().toISOString()}\n`);
}
