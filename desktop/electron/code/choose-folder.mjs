import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

function appleScriptString(value) {
  return `"${String(value || "").replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** The osascript picker, opening at `defaultPath` when one is given. */
export function chooseFolderScript({ prompt = "Open a codebase", defaultPath = "" } = {}) {
  const location = defaultPath ? ` default location (POSIX file ${appleScriptString(defaultPath)})` : "";
  return [
    "try",
    `  POSIX path of (choose folder with prompt ${appleScriptString(prompt)}${location})`,
    "on error number -128",
    '  return ""',
    "end try",
  ].join("\n");
}

/**
 * The closest folder that exists at or above `path`, so a picker can open
 * beside a folder that was renamed or deleted. Empty when nothing matches.
 */
export async function nearestExistingFolder(path, { statImpl = stat } = {}) {
  let current = normalizeFolderPath(path);
  if (!current || !isAbsolute(current)) return "";
  current = resolve(current);
  for (;;) {
    try {
      if ((await statImpl(current)).isDirectory()) return current;
    } catch {
      // Keep walking up.
    }
    const parent = dirname(current);
    if (parent === current) return "";
    current = parent;
  }
}

/** Electron showOpenDialog options for picking a folder. */
export async function chooseFolderDialogOptions({ defaultPath = "", message = "" } = {}) {
  const start = defaultPath ? await nearestExistingFolder(defaultPath) : "";
  return {
    properties: ["openDirectory", "createDirectory"],
    ...(start ? { defaultPath: start } : {}),
    ...(message ? { message: String(message), buttonLabel: "Choose" } : {}),
  };
}

export function normalizeFolderPath(path = "") {
  return String(path || "").trim().replace(/[\\/]+$/, "");
}

export async function resolveCodebaseFolder(path) {
  const folder = normalizeFolderPath(path);
  if (!folder || !isAbsolute(folder)) {
    const error = new Error("Enter an absolute folder path.");
    error.code = "NO_CODEBASE";
    throw error;
  }
  const resolved = resolve(folder);
  try {
    const info = await stat(resolved);
    if (!info.isDirectory()) {
      const error = new Error("That path is not a folder.");
      error.code = "NOT_A_FOLDER";
      throw error;
    }
  } catch (error) {
    if (error.code === "NOT_A_FOLDER" || error.code === "NO_CODEBASE") throw error;
    const missing = new Error("That folder does not exist.");
    missing.code = "MISSING_FOLDER";
    throw missing;
  }
  return resolved;
}

/**
 * Native macOS folder picker for Vite `npm run dev`, where Electron's dialog
 * is not available. Cancel returns null; other osascript failures throw.
 */
export async function chooseFolderWithOsascript({ execFileImpl = execFileAsync, defaultPath = "", message = "" } = {}) {
  const start = defaultPath ? await nearestExistingFolder(defaultPath) : "";
  const script = chooseFolderScript({ ...(message ? { prompt: message } : {}), defaultPath: start });
  try {
    const { stdout } = await execFileImpl("osascript", ["-e", script], { timeout: 180000 });
    return normalizeFolderPath(stdout) || null;
  } catch (error) {
    const detail = `${error?.stderr || ""} ${error?.message || ""}`;
    if (error?.code === 1 || /-128|User canceled/i.test(detail)) return null;
    throw error;
  }
}

export async function chooseDevCodebaseFolder({
  platform = process.platform,
  choose = chooseFolderWithOsascript,
  defaultPath = "",
  message = "",
} = {}) {
  if (platform === "darwin") {
    try {
      return { path: await choose({ defaultPath, message }) || "" };
    } catch {
      return { needsPath: true };
    }
  }
  return { needsPath: true };
}
