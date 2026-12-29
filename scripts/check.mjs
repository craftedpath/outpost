#!/usr/bin/env node
import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The one check for this repository. CI runs it on every push, `release:mac`
 * runs the desktop tests through it before building, and agents run it before
 * saying work is done.
 *
 *   npm run check                      everything
 *   npm run check -- desktop           one part: desktop, ios or site
 *   npm run check -- desktop --tests   tests and types only, no builds
 *
 * Parts run at the same time. Steps inside a part run in order, because the
 * desktop build rewrites files its tests load.
 */
const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PARTS = {
  desktop: [
    { name: "desktop tests", args: ["--prefix", "desktop", "test"] },
    { name: "desktop build", args: ["--prefix", "desktop", "run", "build"], build: true },
    { name: "desktop build output", args: ["--prefix", "desktop", "run", "test:sites"], build: true },
  ],
  ios: [
    { name: "iPhone types", args: ["--prefix", "iOS", "run", "typecheck"] },
    { name: "iPhone tests", args: ["--prefix", "iOS", "test"] },
  ],
  site: [
    { name: "site build", args: ["--prefix", "site", "run", "build"], build: true },
  ],
};

function runStep({ name, args }) {
  const started = Date.now();
  return new Promise((done) => {
    let output = "";
    const child = spawn("npm", args, { cwd: rootDir, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { output += chunk; });
    child.once("error", (error) => done({ name, ok: false, output: error.message, seconds: 0 }));
    child.once("close", (code) => done({ name, ok: code === 0, output, seconds: (Date.now() - started) / 1000 }));
  });
}

/** Node's test runner repeats every failure at the end; other tools end with theirs. */
function failureText(output) {
  const summary = output.lastIndexOf("✖ failing tests:");
  return summary >= 0 ? output.slice(summary) : output.trimEnd().split("\n").slice(-80).join("\n");
}

async function runPart(steps) {
  for (const step of steps) {
    const result = await runStep(step);
    console.log(`${result.ok ? "pass" : "FAIL"}  ${result.name}  ${result.seconds.toFixed(1)}s`);
    if (!result.ok) {
      console.log(`\n${failureText(result.output)}\n`);
      return false;
    }
  }
  return true;
}

const args = process.argv.slice(2);
const testsOnly = args.includes("--tests");
const names = args.filter((arg) => arg !== "--tests");
const unknown = names.filter((name) => !Object.hasOwn(PARTS, name));
if (unknown.length) {
  console.error(`Unknown part: ${unknown.join(", ")}. Use ${Object.keys(PARTS).join(", ")}, or --tests.`);
  process.exitCode = 1;
} else {
  const chosen = names.length ? names : Object.keys(PARTS);
  const results = await Promise.all(chosen.map((name) => runPart(PARTS[name].filter((step) => !testsOnly || !step.build))));
  if (results.includes(false)) process.exitCode = 1;
}
