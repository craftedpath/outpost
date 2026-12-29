import { execFile } from "node:child_process";
import { access, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";

/**
 * Apps Outpost offers under "Open in", in menu order: Finder, editors, then
 * terminals. Terminals only take folders; a file opens its parent folder.
 */
export const LOCAL_EDITORS = [
  { id: "finder", name: "Finder", app: "Finder.app", kind: "finder" },
  { id: "cursor", name: "Cursor", app: "Cursor.app", kind: "editor" },
  { id: "vscode", name: "VS Code", app: "Visual Studio Code.app", kind: "editor" },
  { id: "zed", name: "Zed", app: "Zed.app", kind: "editor" },
  { id: "windsurf", name: "Windsurf", app: "Windsurf.app", kind: "editor" },
  { id: "sublime", name: "Sublime Text", app: "Sublime Text.app", kind: "editor" },
  { id: "phpstorm", name: "PhpStorm", app: "PhpStorm.app", kind: "editor" },
  { id: "webstorm", name: "WebStorm", app: "WebStorm.app", kind: "editor" },
  { id: "xcode", name: "Xcode", app: "Xcode.app", kind: "editor" },
  { id: "nova", name: "Nova", app: "Nova.app", kind: "editor" },
  { id: "bbedit", name: "BBEdit", app: "BBEdit.app", kind: "editor" },
  { id: "ghostty", name: "Ghostty", app: "Ghostty.app", kind: "terminal" },
  { id: "iterm", name: "iTerm", app: "iTerm.app", kind: "terminal" },
  { id: "warp", name: "Warp", app: "Warp.app", kind: "terminal" },
  { id: "terminal", name: "Terminal", app: "Terminal.app", kind: "terminal" },
];

/** Where macOS keeps apps, including Terminal and Finder. */
export const APP_FOLDERS = ["/Applications", join(homedir(), "Applications"), "/System/Applications", "/System/Applications/Utilities", "/System/Library/CoreServices"];

/**
 * Turns a path from a chat reply into an absolute path. Strips `file://`, a
 * trailing `:line` or `:line:column`, expands `~`, and resolves relative paths
 * against the chat's folder. Returns "" when a relative path has no folder.
 */
export function resolveLocalPath(value, root = "", home = homedir()) {
  let text = String(value || "").trim().replace(/^`+|`+$/g, "");
  if (!text || /^(https?:|mailto:|data:|blob:)/i.test(text)) return "";
  if (/^file:\/\//i.test(text)) {
    text = text.replace(/^file:\/\/(localhost)?/i, "");
    try {
      text = decodeURIComponent(text);
    } catch {
      // Keep the raw path when it is not a URI.
    }
  }
  text = text.replace(/:\d+(?::\d+)?$/, "");
  if (text === "~" || text.startsWith("~/")) text = join(home, text.slice(1));
  if (isAbsolute(text)) return resolve(text);
  const folder = String(root || "").trim();
  if (!folder || !isAbsolute(folder)) return "";
  return resolve(folder, text);
}

/** Folders a chat path search never enters: dependencies, build output, and caches. */
const SKIPPED_SEARCH_FOLDERS = new Set(["node_modules", "vendor", "dist", "build", "out", "target", "coverage", "__pycache__", "Pods", "DerivedData"]);

/**
 * Finds files or folders under `root` whose path ends with `relative`, such as
 * `gary-alistair.mp3` written in a reply when the file sits in
 * `audio/auditions/`. Skips hidden and dependency folders and stops after
 * `maxFolders` folders or `timeLimitMs`, so a huge folder cannot stall the menu.
 *
 * @returns {Promise<string[]>}
 */
export async function findUnderRoot(relative, root, { maxFolders = 4000, maxDepth = 8, timeLimitMs = 400 } = {}) {
  const suffix = String(relative || "").replace(/^\.\/+/, "").replace(/\/+$/, "");
  if (!suffix || suffix.startsWith("../") || !root) return [];
  const deadline = Date.now() + timeLimitMs;
  const matches = [];
  const queue = [{ folder: root, depth: 0 }];
  let visited = 0;
  while (queue.length && visited < maxFolders && Date.now() < deadline) {
    const { folder, depth } = queue.shift();
    visited += 1;
    let entries;
    try {
      entries = await readdir(folder, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const path = join(folder, entry.name);
      if (path.endsWith(`/${suffix}`) && path !== join(root, suffix)) matches.push(path);
      if (entry.isDirectory() && depth < maxDepth && !SKIPPED_SEARCH_FOLDERS.has(entry.name)) queue.push({ folder: path, depth: depth + 1 });
    }
  }
  return matches;
}

async function describe(path) {
  try {
    const info = await stat(path);
    return { path, exists: true, kind: info.isDirectory() ? "dir" : "file", modifiedMs: info.mtimeMs };
  } catch {
    return null;
  }
}

/**
 * Reports whether a chat path exists and whether it is a file or folder. A
 * relative path missing from the chat's folder is looked up deeper inside it;
 * when several match, the most recently changed one wins, since a reply
 * usually names files it just made.
 *
 * @returns {Promise<{ path: string, exists: boolean, kind: "file" | "dir" | "" }>}
 */
export async function inspectLocalPath(value, root = "", home = homedir()) {
  const path = resolveLocalPath(value, root, home);
  if (!path) return { path: "", exists: false, kind: "" };
  const direct = await describe(path);
  if (direct) return { path: direct.path, exists: true, kind: direct.kind };
  const folder = String(root || "").trim();
  if (isAbsolute(folder) && path.startsWith(`${resolve(folder)}/`)) {
    const relative = path.slice(resolve(folder).length + 1);
    const found = (await Promise.all((await findUnderRoot(relative, resolve(folder))).map(describe))).filter(Boolean);
    const newest = found.sort((first, second) => second.modifiedMs - first.modifiedMs)[0];
    if (newest) return { path: newest.path, exists: true, kind: newest.kind };
  }
  return { path, exists: false, kind: "" };
}

async function installedAppPath(app, folders) {
  for (const folder of folders) {
    const candidate = join(folder, app);
    try {
      await access(candidate);
      return candidate;
    } catch {
      // Try the next Applications folder.
    }
  }
  return "";
}

/**
 * Lists the known apps installed in the macOS app folders.
 *
 * @returns {Promise<Array<{ id: string, name: string, kind: "finder" | "editor" | "terminal", appPath: string }>>}
 */
export async function listInstalledEditors({ platform = process.platform, folders = APP_FOLDERS } = {}) {
  if (platform !== "darwin") return [];
  const found = await Promise.all(LOCAL_EDITORS.map(async (editor) => ({
    id: editor.id,
    name: editor.name,
    kind: editor.kind,
    appPath: await installedAppPath(editor.app, folders),
  })));
  return found.filter((editor) => editor.appPath);
}

/** Opens a file or folder in one of the installed apps, by id. A terminal opens a file's folder. */
export async function openLocalPathWithEditor(target, editorId, options = {}) {
  let path = String(target || "").trim();
  if (!path || !isAbsolute(path)) return false;
  const editor = (await listInstalledEditors(options)).find((item) => item.id === editorId);
  if (!editor) return false;
  if (editor.kind === "terminal") {
    const info = await stat(path).catch(() => null);
    if (info && !info.isDirectory()) path = dirname(path);
  }
  // Ghostty ignores a folder passed to `open -a`; it needs a new instance told where to start.
  const args = editor.id === "ghostty" ? ["-na", editor.appPath, "--args", `--working-directory=${path}`] : ["-a", editor.appPath, path];
  return new Promise((done) => {
    execFile("open", args, (error) => done(!error));
  });
}
