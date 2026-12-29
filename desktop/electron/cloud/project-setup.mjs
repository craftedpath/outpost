import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { isAbsolute, join, normalize } from "node:path";
import { posixShQuote } from "../code/terminal-session.mjs";

export const CLOUD_CONFIG = join(".outpost", "cloud.json");
const MAX_FILE_BYTES = 20 * 1024 * 1024;

/** How to install what a lockfile describes. The first match in each group is used. */
const INSTALLERS = [
  [["composer.lock", "composer install --no-interaction --no-progress"]],
  [
    ["package-lock.json", "npm ci --no-audit --no-fund"],
    ["pnpm-lock.yaml", "npx -y pnpm install --frozen-lockfile"],
    ["yarn.lock", "npx -y yarn install --frozen-lockfile"],
    ["bun.lock", "npx -y bun install --frozen-lockfile"],
    ["bun.lockb", "npx -y bun install --frozen-lockfile"],
  ],
];
const LARAVEL_ENV = "{ [ -f .env ] || { cp .env.example .env && php artisan key:generate; }; }";

/** The project's top folder and the folders directly inside it, where lockfiles usually are. */
function projectFolders(root) {
  const inner = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && !["node_modules", "vendor"].includes(entry.name))
    .map((entry) => entry.name);
  return ["", ...inner.sort()];
}

const strings = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === "string" && item.trim()) : []);

/**
 * How to prepare a machine for this project. `.outpost/cloud.json` can set
 * `setup` (a shell command), `files` (ignored files to copy, such as `.env`)
 * and `secrets` (names from Outpost's vault to set as environment variables).
 * Without it, dependencies are installed from the lockfiles and nothing
 * private leaves the Mac.
 */
export function readProjectSetup(root) {
  let config = {};
  const file = join(root, CLOUD_CONFIG);
  if (existsSync(file)) {
    try { config = JSON.parse(readFileSync(file, "utf8")) || {}; } catch { throw new Error(`${CLOUD_CONFIG} is not valid JSON.`); }
  }
  const locks = [];
  const steps = [];
  for (const folder of projectFolders(root)) {
    const commands = [];
    for (const group of INSTALLERS) {
      const match = group.find(([lock]) => existsSync(join(root, folder, lock)));
      if (!match) continue;
      locks.push(join(folder, match[0]));
      commands.push(match[1]);
    }
    if (existsSync(join(root, folder, "artisan")) && existsSync(join(root, folder, ".env.example"))) commands.push(LARAVEL_ENV);
    if (commands.length) steps.push(folder ? `(cd ${posixShQuote(folder)} && ${commands.join(" && ")})` : commands.join(" && "));
  }
  const files = strings(config.files).map(normalize);
  for (const path of files) {
    if (isAbsolute(path) || path.startsWith("..")) throw new Error(`${CLOUD_CONFIG} can only copy files inside the project, not ${path}.`);
  }
  return {
    setup: typeof config.setup === "string" ? config.setup.trim() : steps.join(" && "),
    files: files.filter((path) => existsSync(join(root, path)) && statSync(join(root, path)).isFile() && statSync(join(root, path)).size <= MAX_FILE_BYTES),
    secrets: strings(config.secrets),
    locks,
  };
}

/** Changes when the prepared machine image would come out differently. */
export function setupHash(root, { setup, files, locks }, base) {
  const hash = createHash("sha256").update(`${base}\n${setup}\n`);
  for (const path of [...locks, ...files]) hash.update(`${path}\n`).update(readFileSync(join(root, path)));
  return hash.digest("hex").slice(0, 16);
}
