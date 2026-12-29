import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { cp, mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, sep } from "node:path";
import { promisify } from "node:util";
import { posixShQuote } from "../code/terminal-session.mjs";
import { HOME } from "./e2b-provider.mjs";

const REMOTE_SKILLS = `${HOME}/.outpost/skills`;
const MAX_SKILL_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_BYTES = 30 * 1024 * 1024;
const SKIP = new Set(["node_modules", ".git", ".DS_Store", ".venv", "__pycache__"]);

async function filesIn(folder) {
  const found = [];
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (SKIP.has(entry.name) || entry.name.startsWith(".env")) continue;
    const path = join(folder, entry.name);
    if (entry.isDirectory()) found.push(...await filesIn(path));
    else if (entry.isFile()) found.push({ path, ...await stat(path).then(({ size, mtimeMs }) => ({ size, mtimeMs })) });
  }
  return found;
}

/**
 * Copies the thread's skills to the machine and returns the catalog with the
 * paths they have there. A skill in the project is already on the machine. One
 * too large to send keeps only its SKILL.md.
 *
 * @returns {Promise<{skills: object[], key: string}>} `key` changes when any sent file does.
 */
export async function uploadSkills(machine, skills, { root, remoteRoot, lastKey = "" }) {
  const placed = [];
  const sending = [];
  const hash = createHash("sha256");
  let total = 0;
  for (const [index, skill] of skills.entries()) {
    const inProject = relative(root, skill.file);
    if (!inProject.startsWith("..") && !inProject.startsWith(sep)) {
      placed.push({ ...skill, file: `${remoteRoot}/${inProject}` });
      continue;
    }
    const folder = dirname(skill.file);
    let files = await filesIn(folder).catch(() => []);
    const size = files.reduce((sum, file) => sum + file.size, 0);
    if (size > MAX_SKILL_BYTES || total + size > MAX_TOTAL_BYTES) files = files.filter((file) => file.path === skill.file);
    total += files.reduce((sum, file) => sum + file.size, 0);
    const name = `${index}-${basename(folder).replace(/[^\w.-]/g, "-")}`;
    for (const file of files) hash.update(`${name}/${relative(folder, file.path)} ${file.size} ${file.mtimeMs}\n`);
    sending.push({ name, folder, files });
    placed.push({ ...skill, file: `${REMOTE_SKILLS}/${name}/${basename(skill.file)}` });
  }
  const key = hash.digest("hex").slice(0, 16);
  if (key === lastKey || !sending.length) return { skills: placed, key };

  const scratch = await mkdtemp(join(tmpdir(), "outpost-cloud-skills-"));
  try {
    await Promise.all(sending.flatMap(({ name, folder, files }) => files.map((file) => cp(file.path, join(scratch, name, relative(folder, file.path))))));
    const { stdout } = await promisify(execFile)("tar", ["-czf", "-", "-C", scratch, "."], { encoding: "buffer", maxBuffer: 2 * MAX_TOTAL_BYTES, env: { ...process.env, COPYFILE_DISABLE: "1" } });
    const archive = `/tmp/outpost-skills-${key}.tgz`;
    await machine.write(archive, stdout, { requestTimeoutMs: 180_000 });
    const result = await machine.run(`rm -rf ${posixShQuote(REMOTE_SKILLS)} && mkdir -p ${posixShQuote(REMOTE_SKILLS)} && tar -xzf ${archive} -C ${posixShQuote(REMOTE_SKILLS)} && rm -f ${archive}`);
    if (result.exitCode !== 0) throw new Error(`Could not copy skills to the cloud machine: ${result.stderr.trim().slice(-300)}`);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
  return { skills: placed, key };
}
