import { currentToolName } from "../../src/appIdentity.js";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { TOOL_MODE_FULL, TOOL_MODE_REQUEST, TOOL_MODE_REVIEW, normalizeToolMode } from "../../src/toolMode.js";
import {
  BASE_TABLE,
  CHAT_ONLY_EFFECTS,
  DECISION_ALLOW,
  DECISION_ASK,
  DECISION_DENY,
  EFFECT,
  EFFECT_LABELS,
  FLOOR_EFFECTS,
  POLICY_MODES,
  PROFILE_AGENT,
  PROFILE_FOLDER,
  PROFILE_TABLES,
  UNGRANTABLE_EFFECTS,
  matchToolRule,
} from "../../src/toolPolicyTable.js";
import { isFolderRun } from "../code/code-mode.mjs";
import { baseName, blockedChatGitCommand, blockedGitCommand, blockedScheduledGitCommand, commandWords, gitDiscardsWork, inlineShellScript, shellCommands } from "../code/git-policy.mjs";
import { unwrapDeferredMcpCall } from "./mcp-tool-search.mjs";

const REASONS = {
  [EFFECT.ReadOutside]: "reads outside the working folder",
  [EFFECT.WriteOutside]: "writes outside the working folder",
  [EFFECT.Unsandboxed]: "runs outside the shell sandbox",
  [EFFECT.External]: "can change something outside Outpost",
  [EFFECT.Destructive]: "looks destructive",
  [EFFECT.Secrets]: "touches credentials or secret files",
  [EFFECT.Protected]: "Outpost's own credentials are off limits to tools.",
  [EFFECT.GitCommit]: "commits or pushes",
};

const GIT_COMMIT_NO_FOLDER_REASON = "This thread has no folder open, so there is no codebase to commit from. Commit and push from a thread in that folder or Outpost's Changes panel.";
const GIT_COMMIT_SCHEDULE_REASON = "This schedule is not allowed to commit and push. Leave the changes for the user to review in Outpost's Changes panel.";

const READ_BUILTINS = new Set(["read", "grep", "find", "ls"]);
const WRITE_BUILTINS = new Set(["edit", "write"]);
const SHELL_BUILTINS = new Set(["bash", "powershell"]);
const NETWORK_BUILTINS = new Set(["web_search", "web_fetch", "search_web"]);

const READ_VERBS = new Set(["get", "list", "search", "read", "fetch", "find", "query", "describe", "view", "show", "lookup", "retrieve", "count", "check", "status", "inspect", "guide", "load", "browse", "export", "download", "whoami", "ask"]);
const DESTRUCTIVE_VERBS = new Set(["delete", "remove", "drop", "purge", "destroy", "wipe", "erase", "truncate", "uninstall"]);
const WRITE_VERBS = new Set([
  "create", "update", "send", "post", "put", "patch", "write", "add", "set", "publish", "purchase", "pay", "charge", "checkout",
  "email", "sms", "invite", "merge", "close", "archive", "move", "upload", "execute", "run", "deploy", "cancel", "refund",
  "transfer", "approve", "reply", "comment", "share", "book", "order", "submit", "trigger", "start", "stop", "restart", "edit",
  "insert", "grant", "revoke", "rename", "assign", "schedule", "message", "notify", "call", "buy", "subscribe", "unsubscribe",
]);
const NESTED_NAME_KEYS = ["tool_slug", "tool_name", "toolName", "tool", "action", "name"];
const NESTED_LIST_KEYS = ["tools", "steps", "actions", "calls", "requests"];
const ACTION_KEYS = ["action", "operation"];

const SECRET_SEGMENTS = new Set([".ssh", ".aws", ".gnupg", ".kube", ".azure", "Keychains"]);
const SECRET_FILES = /^(?:\.env(?:\.(?!example$|sample$|template$).+)?|\.netrc|\.npmrc|\.pypirc|\.git-credentials|credentials(?:\.json)?|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?|.*\.(?:pem|p12|pfx|keystore))$/i;
const SECRET_SUFFIXES = [`.config${sep}gh${sep}hosts.yml`, `.docker${sep}config.json`, `.config${sep}gcloud`];

const PUBLISH_PROGRAMS = {
  npm: ["publish", "unpublish", "deprecate"],
  pnpm: ["publish"],
  yarn: ["publish"],
  bun: ["publish"],
  cargo: ["publish", "yank"],
  twine: ["upload"],
  gem: ["push", "yank"],
  docker: ["push"],
  vercel: ["deploy", "--prod", "promote", "rollback"],
  netlify: ["deploy"],
  fly: ["deploy"],
  flyctl: ["deploy"],
  wrangler: ["deploy", "publish"],
  firebase: ["deploy"],
  heroku: ["deploy", "releases:rollback"],
  terraform: ["apply", "destroy"],
  kubectl: ["apply", "delete", "create", "replace", "patch", "rollout", "scale"],
};
/** Programs that run another program: `npx wrangler deploy`, `npm exec -- wrangler deploy`. */
const PACKAGE_RUNNERS = new Set(["npx", "bunx", "pnpx"]);
const PACKAGE_MANAGERS = new Set(["npm", "pnpm", "yarn", "bun"]);
const TASK_RUNNERS = new Set(["make", "just", "task"]);
const RUNNER_OPTIONS_WITH_VALUE = new Set(["--prefix", "-C", "--dir", "--cwd", "-w", "--workspace", "--filter", "-F", "-p", "--package", "--import", "--require", "--loader", "--env-file", "-f"]);
/** A script named for one of these acts on the world outside this Mac, unless its name says it only checks. */
const RELEASE_WORDS = new Set(["release", "deploy", "publish"]);
const CHECK_WORDS = new Set(["test", "tests", "check", "lint"]);
const GH_WRITE_ACTIONS = new Set(["create", "merge", "delete", "close", "comment", "edit", "reopen", "review", "upload", "rename", "transfer", "archive", "set", "run", "enable", "disable", "rerun", "cancel", "ready"]);
const SHELL_INTERPRETERS = new Set(["sh", "bash", "zsh", "dash", "fish", "ksh", "python", "python3", "node", "ruby", "perl", "pwsh", "powershell"]);
/** Programs that change the files they name. A target outside the working folder is an outside write. */
const MUTATING_PROGRAMS = new Set(["rm", "rmdir", "mv", "cp", "touch", "mkdir", "ln", "tee", "truncate", "install", "rsync", "unlink", "chmod", "chown"]);
/** Programs whose first word after the program is a subcommand, so a grant covers `npm test`, not all of npm. */
const SUBCOMMAND_PROGRAMS = new Set([
  "npm", "pnpm", "yarn", "bun", "deno", "git", "gh", "docker", "kubectl", "cargo", "go", "composer", "brew", "pip", "pip3", "uv",
  "poetry", "make", "dotnet", "swift", "flutter", "rails", "bundle", "mix", "terraform", "vercel", "wrangler", "herd", "valet", "sail",
]);
/** Subcommands that only run something else, so the grant also names what they run: `npm run build`, `php artisan test`. */
const RUNNER_SUBCOMMANDS = new Set(["run", "exec", "artisan", "x", "dlx", "-m"]);
const SCRIPT_RUNNERS = new Set(["npx", "bunx", "pnpx", "php", "python", "python3", "node", "ruby", "perl", "bash", "sh", "zsh"]);
/** Interpreter flags that run code given inline, which no grant can describe. */
const INLINE_CODE_FLAGS = new Set(["-c", "-e", "-r", "--eval", "--command", "-p", "--print"]);

export function profileForRequest(request = {}) {
  return isFolderRun(request) ? PROFILE_FOLDER : PROFILE_AGENT;
}

/**
 * How a scheduled routine run differs from a chat. `unattended` runs have
 * nobody watching, so a call that would ask is denied instead of waiting.
 * `allowGitWrites` lets a codebase schedule commit and push to its current
 * branch; it never applies to a run without a folder.
 *
 * @returns {{unattended: boolean, allowGitWrites: boolean}}
 */
export function scheduledRunPolicy(request = {}) {
  const scheduled = request?.scheduledRun;
  if (!scheduled || typeof scheduled !== "object") return { unattended: false, allowGitWrites: false };
  return {
    unattended: scheduled.unattended === true,
    allowGitWrites: scheduled.allowGitWrites === true && profileForRequest(request) === PROFILE_FOLDER,
  };
}

/**
 * Index the tools Outpost hands to Pi by public name so the policy knows where a
 * tool came from and what its server says about it.
 *
 * @param {{workspace?: object|null, mcp?: object|null, browser?: object|null, image?: object|null, plan?: object|null}} runtimes
 * @returns {Map<string, {source: string, effect?: string, server?: string, serverId?: string, remoteName?: string, annotations?: object}>}
 */
export function buildToolCatalog({ workspace = null, mcp = null, browser = null, image = null, plan = null } = {}) {
  const catalog = new Map();
  for (const [source, runtime] of [["workspace", workspace], ["mcp", mcp], ["browser", browser], ["image", image], ["plan", plan]]) {
    const list = [
      ...(Array.isArray(runtime?.allTools) ? runtime.allTools : []),
      ...(Array.isArray(runtime?.tools) ? runtime.tools : []),
    ];
    for (const tool of list) {
      if (tool?.name) catalog.set(tool.name, { ...(tool.policy || {}), source: tool.policy?.source || source });
    }
  }
  return catalog;
}

function nameTokens(name) {
  return String(name || "")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** The effect the verbs in a name imply, or "" when it has no known verb. */
function effectFromVerbs(name) {
  const tokens = nameTokens(name);
  if (tokens.some((token) => DESTRUCTIVE_VERBS.has(token))) return EFFECT.Destructive;
  if (tokens.some((token) => WRITE_VERBS.has(token))) return EFFECT.External;
  if (tokens.some((token) => READ_VERBS.has(token))) return EFFECT.Network;
  return "";
}

/** Classify a tool by the verbs in its name. Unknown names count as external. */
export function effectFromToolName(name) {
  return effectFromVerbs(name) || EFFECT.External;
}

/**
 * Multi-action tools name the operation in an `action` argument, such as
 * `{action: "create"}` on a tool that can also delete. The annotation has to
 * cover the tool's worst action, so a known verb here is the more precise
 * signal for this call.
 */
function actionName(input) {
  if (!input || typeof input !== "object") return "";
  const value = ACTION_KEYS.map((key) => input[key]).find((item) => typeof item === "string" && item.trim());
  return value ? value.trim().toLowerCase() : "";
}

/**
 * MCP annotations are hints from the server, so they only set the default. A
 * user rule for the tool or its server always wins over them.
 */
export function effectFromAnnotations(annotations, fallbackName) {
  if (annotations && typeof annotations === "object") {
    if (annotations.readOnlyHint === true) return EFFECT.Network;
    if (annotations.destructiveHint === true) return EFFECT.Destructive;
    if (annotations.readOnlyHint === false) return EFFECT.External;
  }
  return effectFromToolName(fallbackName);
}

/**
 * How Settings lists a connected tool: its usual effect, and whether it can
 * also delete. A multi-action tool is annotated with its worst action, but
 * most calls create or update, so it is listed as a change that can delete.
 *
 * @param {{annotations?: object|null, remoteName?: string, workspaceProvider?: boolean}} policy
 * @returns {{effect: string, canDelete: boolean}}
 */
export function toolDisplayEffect(policy = {}) {
  const name = policy.remoteName || "";
  let effect = effectFromAnnotations(policy.annotations, name);
  const canDelete = effect === EFFECT.Destructive && effectFromVerbs(name) !== EFFECT.Destructive;
  if (canDelete) effect = EFFECT.External;
  if (policy.workspaceProvider) effect = effect === EFFECT.Network ? EFFECT.WorkspaceRead : effect === EFFECT.External ? EFFECT.Workspace : effect;
  return { effect, canDelete };
}

/** Tool routers such as Composio name the real action in their arguments. */
function nestedToolNames(input) {
  if (!input || typeof input !== "object") return [];
  const names = [];
  for (const key of NESTED_LIST_KEYS) {
    for (const item of Array.isArray(input[key]) ? input[key] : []) {
      const nested = NESTED_NAME_KEYS.map((nameKey) => item?.[nameKey]).find((value) => typeof value === "string" && value);
      if (nested) names.push(nested);
    }
  }
  if (!names.length) {
    const direct = ["tool_slug", "tool_name", "toolName"].map((key) => input[key]).find((value) => typeof value === "string" && value);
    if (direct) names.push(direct);
  }
  return names;
}

const EFFECT_SEVERITY = [
  EFFECT.Read, EFFECT.WorkspaceRead, EFFECT.Network, EFFECT.ReadOutside, EFFECT.Workspace, EFFECT.Browser, EFFECT.Write,
  EFFECT.Execute, EFFECT.Unsandboxed, EFFECT.External, EFFECT.WriteOutside, EFFECT.Secrets, EFFECT.Destructive, EFFECT.Control, EFFECT.GitCommit, EFFECT.GitWrite, EFFECT.Protected,
];

function worstEffect(effects) {
  return effects.reduce((worst, effect) => (EFFECT_SEVERITY.indexOf(effect) > EFFECT_SEVERITY.indexOf(worst) ? effect : worst), EFFECT.Read);
}

function expandPath(value, cwd) {
  const text = String(value || "").trim();
  if (!text) return resolve(cwd || ".");
  if (text === "~") return homedir();
  if (text.startsWith("~/")) return resolve(homedir(), text.slice(2));
  return isAbsolute(text) ? resolve(text) : resolve(cwd || ".", text);
}

function isInside(root, target) {
  if (!root) return false;
  const path = relative(resolve(root), target);
  return path === "" || (!path.startsWith("..") && !isAbsolute(path));
}

export function isSecretPath(target) {
  const segments = target.split(sep);
  if (segments.some((segment) => SECRET_SEGMENTS.has(segment))) return true;
  if (SECRET_SUFFIXES.some((suffix) => target.includes(suffix))) return true;
  return SECRET_FILES.test(segments.at(-1) || "");
}

/**
 * @param {string} value Path as the model wrote it.
 * @param {{cwd?: string, readRoots?: string[], protectedPaths?: string[]}} context
 */
export function classifyPath(value, { cwd = "", readRoots = [], protectedPaths = [] } = {}, { writing = false } = {}) {
  const target = expandPath(value, cwd);
  if (protectedPaths.some((path) => isInside(path, target))) return EFFECT.Protected;
  if (isSecretPath(target)) return EFFECT.Secrets;
  if (isInside(cwd, target)) return writing ? EFFECT.Write : EFFECT.Read;
  if (!writing && readRoots.some((root) => isInside(root, target))) return EFFECT.Read;
  return writing ? EFFECT.WriteOutside : EFFECT.ReadOutside;
}

function looksLikePath(word) {
  return word.startsWith("/") || word.startsWith("~/") || word.startsWith("./") || word.startsWith("../") || word.startsWith(".env") || /\.(?:pem|p12|pfx|keystore)$/i.test(word);
}

/** What is left once options, and the values some of them take, are dropped. */
function runnerOperands(args) {
  const operands = [];
  for (let index = 0; index < args.length; index += 1) {
    if (RUNNER_OPTIONS_WITH_VALUE.has(args[index])) index += 1;
    else if (!args[index].startsWith("-")) operands.push(args[index]);
  }
  return operands;
}

/** The command a package runner starts, or null when it starts none. */
function packageRunnerCommand(name, args) {
  let rest = PACKAGE_RUNNERS.has(name) ? args : null;
  if (PACKAGE_MANAGERS.has(name)) {
    const [first] = runnerOperands(args);
    if (["exec", "x", "dlx"].includes(first)) rest = args.slice(args.indexOf(first) + 1);
    else if (first !== name && PUBLISH_PROGRAMS[first]) rest = args.slice(args.indexOf(first));
  }
  const [program] = rest ? runnerOperands(rest) : [];
  if (!program) return null;
  return [program.replace(/(?<=.)@[^/]*$/, ""), ...rest.slice(rest.indexOf(program) + 1)];
}

function isReleaseName(value) {
  const words = baseName(value).replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/);
  return words.some((word) => RELEASE_WORDS.has(word)) && !words.some((word) => CHECK_WORDS.has(word));
}

/** Whether a command runs a script named for a release or deploy, such as `npm run site:deploy`. */
function runsReleaseScript(program, args) {
  const name = baseName(program).toLowerCase();
  if (PACKAGE_MANAGERS.has(name)) {
    const run = args.findIndex((arg) => arg === "run" || arg === "run-script");
    if (run < 0 && name === "npm") return false;
    return isReleaseName(runnerOperands(args.slice(run + 1))[0]);
  }
  if (TASK_RUNNERS.has(name)) return runnerOperands(args).some(isReleaseName);
  if (SCRIPT_RUNNERS.has(name) || SHELL_INTERPRETERS.has(name) || name === "tsx" || name === "source" || name === ".") {
    const readsOnly = args.includes("--check") || (["sh", "bash", "zsh"].includes(name) && args.includes("-n"));
    if (readsOnly || args.some((arg) => INLINE_CODE_FLAGS.has(arg)) || inlineShellScript([program, ...args]) !== null) return false;
    return isReleaseName(runnerOperands(args)[0]);
  }
  return /\/|\.(?:sh|[cm]?[jt]s|py|rb)$/.test(program) && isReleaseName(program);
}

function simpleCommandEffect(words, context) {
  const [program, ...args] = commandWords(words);
  if (!program) return EFFECT.Execute;
  const name = baseName(program).toLowerCase();
  const wrapped = words.map(baseName);
  if (wrapped.includes("sudo") || wrapped.includes("doas")) return EFFECT.Destructive;
  const started = packageRunnerCommand(name, args);
  if (started) return simpleCommandEffect(started, context);
  if (name === "rm" && args.some((arg) => /^-[a-zA-Z]*[rR]/.test(arg) || arg === "--recursive")) {
    const targets = args.filter((arg) => !arg.startsWith("-"));
    const contained = targets.length > 0 && targets.every((target) => !/[$`*]/.test(target.split("/")[0])
      && classifyPath(target, context, { writing: true }) === EFFECT.Write
      && expandPath(target, context.cwd) !== resolve(context.cwd || "."));
    if (!contained) return EFFECT.Destructive;
  }
  if ((name === "chmod" || name === "chown") && args.some((arg) => /^-[a-zA-Z]*R/.test(arg) || arg === "--recursive")) return EFFECT.Destructive;
  if (["mkfs", "dd", "shred", "diskutil", "launchctl", "crontab", "shutdown", "reboot", "killall"].includes(name) || name.startsWith("mkfs.")) return EFFECT.Destructive;
  if (name === "gh" && args.slice(0, 3).some((arg) => GH_WRITE_ACTIONS.has(arg))) return EFFECT.External;
  if (PUBLISH_PROGRAMS[name]?.some((action) => args.includes(action))) return EFFECT.External;
  if (runsReleaseScript(program, args)) return EFFECT.External;
  if ((name === "curl" || name === "wget") && args.some((arg) => /^(?:-d|--data.*|-F|--form.*|-T|--upload-file|--post-data.*|--post-file.*)$/.test(arg) || /^-X(?:POST|PUT|PATCH|DELETE)$/i.test(arg) || /^(?:POST|PUT|PATCH|DELETE)$/i.test(arg))) return EFFECT.External;
  const pathEffects = args.filter(looksLikePath).map((arg) => classifyPath(arg, context));
  if (pathEffects.includes(EFFECT.Protected)) return EFFECT.Protected;
  if (pathEffects.includes(EFFECT.Secrets)) return EFFECT.Secrets;
  if (MUTATING_PROGRAMS.has(name) && context.cwd) {
    const operands = args.filter((arg) => !arg.startsWith("-"));
    // A copy only writes its destination; everything else changes each operand.
    const targets = ["cp", "rsync", "install", "ln"].includes(name) ? operands.slice(-1) : operands;
    if (targets.some((target) => classifyPath(target, context, { writing: true }) === EFFECT.WriteOutside)) {
      return ["rm", "rmdir", "unlink"].includes(name) ? EFFECT.Destructive : EFFECT.WriteOutside;
    }
  }
  return EFFECT.Execute;
}

/**
 * The words a grant for one simple command names: the program, plus its
 * subcommand or script, so allowing `npm test` does not allow all of npm.
 * Returns null when no grant can describe the command, such as inline code.
 */
export function commandGrantPrefix(words) {
  const [program, ...args] = commandWords(words);
  if (!program || inlineShellScript(words) !== null) return null;
  const name = baseName(program).toLowerCase();
  const operands = args.filter((arg) => !arg.startsWith("-") || arg === "-m");
  if (SCRIPT_RUNNERS.has(name) || SUBCOMMAND_PROGRAMS.has(name)) {
    if (SCRIPT_RUNNERS.has(name) && args.some((arg) => INLINE_CODE_FLAGS.has(arg))) return null;
    const [first, second] = operands;
    if (!first) return [name];
    if (first === "-m" || RUNNER_SUBCOMMANDS.has(first)) return second ? [name, first, second] : [name, first];
    return [name, first];
  }
  return [name];
}

/**
 * Shell text cannot be fully understood without running it, so this only
 * separates the obvious cases. Anything it cannot place is plain `execute`.
 */
export function classifyShellCommand(command, context = {}) {
  // A chat may run any git command: one that discards work or rewrites the remote is
  // destructive, the rest are git changes. A scheduled run keeps to commit and push.
  if (blockedChatGitCommand(command)) {
    if (context.scheduled?.unattended || context.scheduled?.allowGitWrites) return EFFECT.GitWrite;
    return gitDiscardsWork(command) ? EFFECT.Destructive : EFFECT.GitCommit;
  }
  if (blockedGitCommand(command)) return EFFECT.GitCommit;
  const commands = shellCommands(command);
  const programs = commands.map((words) => baseName(commandWords(words)[0] || "").toLowerCase());
  const downloads = programs.some((name) => name === "curl" || name === "wget");
  // `curl … | sh` and `bash -c "$(curl …)"` both run whatever was downloaded.
  const runsOutput = /\|/.test(String(command)) || commands.some((words) => inlineShellScript(words)?.includes("$()"));
  if (downloads && runsOutput && programs.some((name) => name === "eval" || SHELL_INTERPRETERS.has(name))) return EFFECT.Destructive;
  return worstEffect([EFFECT.Execute, ...commands.map((words) => simpleCommandEffect(words, context))]);
}

// A matching chat or standing grant skips the prompt and has no fresh answer.
export function foregroundApproved(call, decision, answer) {
  return decision.effect === EFFECT.Control && requestsForegroundControl(call)
    && (Boolean(answer) || (decision.decision === DECISION_ALLOW && decision.via === "grant"));
}

export function requestsForegroundControl(event = {}) {
  const toolName = String(event.toolName || "");
  if (toolName === "computer_bring_to_front") return true;
  if (!toolName.startsWith("cua_") && !toolName.startsWith("computer_")) return false;
  const input = event.input || {};
  return input.delivery_mode === "foreground" || (Array.isArray(input.steps) && input.steps.some((step) => step.arguments?.delivery_mode === "foreground"));
}

/**
 * True when a shell call asked to leave the sandbox. Only meaningful while the
 * sandbox is on; otherwise every command already runs unsandboxed.
 */
export function requestsUnsandboxed(event = {}, context = {}) {
  return Boolean(context.sandboxed) && SHELL_BUILTINS.has(String(event.toolName || "")) && event.input?.dangerouslyDisableSandbox === true;
}

/** Grant keys contain "|". Keys saved by older Outpost versions do not, and are dropped. */
const GRANT_SEPARATOR = "|";
/** Grant kinds scoped to a folder, which also cover every folder inside it. */
const FOLDER_GRANT_KINDS = new Set(["read-outside", "write-outside"]);

export function isScopedGrantKey(key) {
  return String(key || "").includes(GRANT_SEPARATOR);
}

function scopedGrantKey(...parts) {
  return parts.map((part) => String(part ?? "")).join(GRANT_SEPARATOR);
}

function displayPath(path) {
  const home = homedir();
  return path === home ? "~" : path.startsWith(`${home}${sep}`) ? `~${path.slice(home.length)}` : path;
}

function folderLabel(cwd) {
  return basename(String(cwd || "")) || displayPath(String(cwd || "")) || "this folder";
}

/** The folder a path grant covers: the path itself when it is a folder, otherwise its parent. */
function grantFolder(target) {
  try {
    if (statSync(target).isDirectory()) return target;
  } catch { /* A path that does not exist yet is a file to be written. */ }
  return dirname(target);
}

/**
 * One grant per simple command in a shell line, so `npm test && npm run lint`
 * needs both `npm test` and `npm run lint`. Null when any part has no prefix a
 * grant could name.
 */
function shellGrants(command, context, kind) {
  const prefixes = shellCommands(command).map((words) => commandGrantPrefix(words));
  if (!prefixes.length || prefixes.some((prefix) => !prefix)) return [];
  const where = folderLabel(context.cwd);
  const unique = [...new Set(prefixes.map((prefix) => prefix.join(" ")))];
  return unique.map((prefix) => ({
    key: scopedGrantKey(kind, resolve(context.cwd || "."), prefix),
    label: kind === "unsandboxed" ? `Run “${prefix}” outside the sandbox in ${where}` : `Run “${prefix}” in ${where}`,
  }));
}

/**
 * What an approval of this call may cover, narrowest useful scope first:
 * shell commands by command and codebase, file edits by codebase, outside
 * reads and writes by folder, secrets by file, and connected tools by server,
 * tool, and action.
 *
 * @returns {{key: string, label: string}[]}
 */
function callGrants({ toolName, input, entry, effect, action, nestedKey }, context) {
  // Bringing a window forward only borrows focus for a moment, so it may be
  // allowed for the chat or always.
  if (effect === EFFECT.Control) {
    return toolName.startsWith("cua_")
      ? [{ key: scopedGrantKey("foreground", "browser"), label: "Bring Outpost's browser forward" }]
      : [{ key: scopedGrantKey("foreground", "apps"), label: "Bring apps on this Mac forward" }];
  }
  if (UNGRANTABLE_EFFECTS.has(effect)) return [];
  const cwd = resolve(context.cwd || ".");
  if (SHELL_BUILTINS.has(toolName)) {
    if (effect === EFFECT.Execute) return shellGrants(input.command, context, "exec");
    if (effect === EFFECT.Unsandboxed) return shellGrants(input.command, context, "unsandboxed");
    if (effect === EFFECT.GitCommit) return [{ key: scopedGrantKey("git-commit", cwd), label: `Commit and push in ${folderLabel(cwd)}` }];
    if (effect === EFFECT.WriteOutside) {
      const folders = [...new Set(shellCommands(input.command).flatMap((words) => commandWords(words).slice(1))
        .filter((arg) => !arg.startsWith("-"))
        .map((arg) => expandPath(arg, context.cwd))
        .filter((target) => classifyPath(target, context, { writing: true }) === EFFECT.WriteOutside)
        .map(grantFolder))];
      const prefix = shellGrants(input.command, context, "exec");
      if (!folders.length || !prefix.length) return [];
      return [...prefix, ...folders.map((folder) => ({ key: scopedGrantKey("write-outside", folder), label: `Edit files in ${displayPath(folder)}` }))];
    }
    return [];
  }
  if (READ_BUILTINS.has(toolName) || WRITE_BUILTINS.has(toolName)) {
    const target = expandPath(input.path, context.cwd);
    if (effect === EFFECT.Write) return [{ key: scopedGrantKey("write", cwd), label: `Edit files in ${folderLabel(cwd)}` }];
    if (effect === EFFECT.ReadOutside) {
      const folder = grantFolder(target);
      return [{ key: scopedGrantKey("read-outside", folder), label: `Read files in ${displayPath(folder)}` }];
    }
    if (effect === EFFECT.WriteOutside) {
      const folder = dirname(target);
      return [{ key: scopedGrantKey("write-outside", folder), label: `Edit files in ${displayPath(folder)}` }];
    }
    if (effect === EFFECT.Secrets) return [{ key: scopedGrantKey("secrets", target), label: `Read or edit ${displayPath(target)}` }];
    return [];
  }
  const id = entry?.source === "mcp" && entry.serverId && entry.remoteName ? `${entry.serverId}:${entry.remoteName}` : toolName;
  const scope = nestedKey || action;
  const server = entry?.serverLabel || entry?.server || "";
  const name = entry?.title || entry?.remoteName || toolName;
  return [{
    key: scopedGrantKey("tool", id, effect, scope),
    label: [server, name, scope].filter(Boolean).join(" · "),
  }];
}

/**
 * True when the saved grants cover this key. A folder grant also covers every
 * folder inside it.
 */
export function grantCovered(grants, key) {
  if (!grants?.has) return false;
  if (grants.has(key)) return true;
  const [kind, ...rest] = String(key).split(GRANT_SEPARATOR);
  if (!FOLDER_GRANT_KINDS.has(kind)) return false;
  let folder = rest.join(GRANT_SEPARATOR);
  for (let parent = dirname(folder); parent !== folder; folder = parent, parent = dirname(folder)) {
    if (grants.has(scopedGrantKey(kind, parent))) return true;
  }
  return false;
}

/**
 * @param {{toolName?: string, input?: object}} event Pi `tool_call` event.
 * @param {{catalog?: Map<string, object>, cwd?: string, readRoots?: string[], protectedPaths?: string[], sandboxed?: boolean}} context
 * @returns {{effect: string, source: string, action: string, server: string, servers: string[], grants: {key: string, label: string}[], standing: boolean}}
 */
export function classifyToolCall(event = {}, context = {}) {
  const toolName = String(event.toolName || "");
  const input = event.input || {};
  const entry = context.catalog?.get?.(toolName) || null;
  let effect;
  let source = entry?.source || "unknown";
  let action = "";

  if (requestsForegroundControl(event)) {
    effect = EFFECT.Control;
  } else if (toolName === "computer_apps") {
    source = "computer";
    effect = input.launch ? EFFECT.Desktop : EFFECT.Read;
  } else if (toolName === "computer_live") {
    source = "computer";
    effect = Array.isArray(input.actions) && input.actions.length > 0 ? EFFECT.Desktop : EFFECT.Read;
  } else if (source === "preview") {
    effect = input.command
      ? classifyShellCommand(input.command, context)
      : input.url ? EFFECT.Network : EFFECT.Read;
  } else if (entry?.effect) {
    effect = entry.effect;
  } else if (entry?.source === "workspace") {
    effect = effectFromToolName(toolName) === EFFECT.Network ? EFFECT.WorkspaceRead : EFFECT.Workspace;
  } else if (entry?.source === "browser") {
    effect = EFFECT.Browser;
  } else if (entry?.source === "mcp") {
    const nested = nestedToolNames(input);
    action = nested.length ? "" : actionName(input);
    effect = nested.length
      ? worstEffect(nested.map((name) => effectFromToolName(name)))
      : effectFromVerbs(action) || effectFromAnnotations(entry.annotations, entry.remoteName || toolName);
    // Outpost's own workspace server changes Outpost records, not the outside world.
    if (entry.workspaceProvider) effect = effect === EFFECT.Network ? EFFECT.WorkspaceRead : effect === EFFECT.External ? EFFECT.Workspace : effect;
  } else if (READ_BUILTINS.has(toolName)) {
    source = "builtin";
    effect = classifyPath(input.path, context);
  } else if (WRITE_BUILTINS.has(toolName)) {
    source = "builtin";
    effect = classifyPath(input.path, context, { writing: true });
  } else if (SHELL_BUILTINS.has(toolName)) {
    source = "builtin";
    effect = classifyShellCommand(input.command, context);
    if (requestsUnsandboxed(event, context)) effect = worstEffect([effect, EFFECT.Unsandboxed]);
  } else if (NETWORK_BUILTINS.has(toolName)) {
    source = "builtin";
    effect = EFFECT.Network;
  } else {
    effect = EFFECT.External;
  }

  const nestedKey = nestedToolNames(input).map((name) => name.toLowerCase()).sort().join(",");
  return {
    effect,
    source,
    action,
    server: entry?.server || "",
    servers: [entry?.server, entry?.serverId, entry?.pluginId].filter(Boolean),
    grants: callGrants({ toolName, input, entry, effect, action, nestedKey }, context),
    standing: !CHAT_ONLY_EFFECTS.has(effect),
  };
}

/**
 * The single permission decision for a tool call.
 *
 * @param {{toolName?: string, input?: object}} event
 * `grants` lists what an approval may cover; it is empty unless the call asks
 * because of its mode, since a grant cannot loosen a floor or a user's "Always
 * ask" rule. `standing` says whether "Always allow" may save those grants.
 * `reviewable` marks the asks Approve for me hands to the reviewer first.
 *
 * @param {{toolName?: string, input?: object}} event
 * @param {{profile?: string, mode?: string, catalog?: Map<string, object>, cwd?: string, readRoots?: string[], protectedPaths?: string[], rules?: object[], grants?: {has(key: string): boolean}, scheduled?: {unattended?: boolean, allowGitWrites?: boolean}, sandboxed?: boolean}} context
 * @returns {{decision: string, effect: string, server: string, action: string, reason: string, grants: {key: string, label: string}[], standing: boolean, reviewable: boolean, risky: boolean, via: string}}
 */
export function decideToolCall(event = {}, context = {}) {
  const unwrapped = unwrapDeferredMcpCall(event, context.catalog);
  if (unwrapped?.error) {
    return {
      decision: DECISION_DENY,
      effect: EFFECT.External,
      server: "",
      action: "",
      grants: [],
      standing: false,
      reviewable: false,
      risky: false,
      via: "floor",
      reason: unwrapped.error,
    };
  }
  const targetEvent = unwrapped ? { ...event, toolName: unwrapped.toolName, input: unwrapped.input } : event;
  const decided = decideAttendedToolCall(targetEvent, context);
  if (decided.decision !== DECISION_ASK || !context.scheduled?.unattended) return decided;
  const label = EFFECT_LABELS[decided.effect] || "this action";
  return {
    ...decided,
    decision: DECISION_DENY,
    grants: [],
    reviewable: false,
    via: "schedule",
    reason: `This scheduled run has nobody to approve ${label}. Skip this step and say in the report what was not done.`,
  };
}

function decideAttendedToolCall(event = {}, context = {}) {
  // A caller that names no folder gets the profile without commits.
  const profile = context.profile === PROFILE_FOLDER ? PROFILE_FOLDER : PROFILE_AGENT;
  const mode = normalizeToolMode(context.mode);
  const classified = classifyToolCall(event, context);
  const { effect, server, action } = classified;
  const row = PROFILE_TABLES[profile][effect] || BASE_TABLE[EFFECT.External];
  const result = (decision, via) => {
    const askedByMode = decision === DECISION_ASK && (via === "mode" || via === "grant");
    return {
      decision,
      effect,
      server,
      action,
      grants: askedByMode ? classified.grants : [],
      standing: askedByMode && classified.standing,
      reviewable: decision === DECISION_ASK && via === "mode" && mode === TOOL_MODE_REVIEW,
      risky: UNGRANTABLE_EFFECTS.has(effect) || CHAT_ONLY_EFFECTS.has(effect),
      via,
      reason: effect === EFFECT.GitWrite ? blockedScheduledGitCommand(event.input?.command || "") : REASONS[effect] || "",
    };
  };

  if (effect === EFFECT.GitWrite && context.scheduled?.allowGitWrites && profile === PROFILE_FOLDER) {
    return { ...result(DECISION_DENY, "floor"), reason: blockedScheduledGitCommand(event.input?.command || "") };
  }
  if (effect === EFFECT.Destructive && profile !== PROFILE_FOLDER && blockedChatGitCommand(String(event.input?.command || ""))) {
    return { ...result(DECISION_DENY, "mode"), reason: GIT_COMMIT_NO_FOLDER_REASON };
  }
  if (effect === EFFECT.GitCommit) {
    if (profile !== PROFILE_FOLDER) return { ...result(DECISION_DENY, "mode"), reason: GIT_COMMIT_NO_FOLDER_REASON };
    if (context.scheduled?.allowGitWrites) return result(DECISION_ALLOW, "schedule");
    if (context.scheduled?.unattended) return { ...result(DECISION_DENY, "schedule"), reason: GIT_COMMIT_SCHEDULE_REASON };
  }
  // Foreground control asks in every mode and no rule loosens it, but a chat
  // or standing grant from its own prompt does.
  if (effect === EFFECT.Control && classified.grants.length) {
    return result(classified.grants.every((grant) => grantCovered(context.grants, grant.key)) ? DECISION_ALLOW : DECISION_ASK, "grant");
  }
  if (FLOOR_EFFECTS.has(effect)) return result(row[POLICY_MODES.indexOf(mode)], "floor");
  // Preview starts are shell commands, including for explicit Bash rules.
  const previewStart = classified.source === "preview" && event.input?.command;
  const shellRule = previewStart && matchToolRule(context.rules, { toolName: "bash", effect });
  const rule = matchToolRule(context.rules, { toolName: event.toolName, servers: classified.servers, effect });
  if (shellRule?.decision === DECISION_DENY || rule?.decision === DECISION_DENY) return result(DECISION_DENY, "rule");
  if (shellRule?.decision === DECISION_ASK) return result(DECISION_ASK, "rule");
  if (rule) return result(rule.decision, "rule");
  if (shellRule) return result(shellRule.decision, "rule");
  const decision = row[POLICY_MODES.indexOf(mode)];
  const { grants } = classified;
  if (decision === DECISION_ASK && grants.length && grants.every((grant) => grantCovered(context.grants, grant.key))) {
    return result(DECISION_ALLOW, "grant");
  }
  return result(decision, "mode");
}

/** Threads whose "Allow for this chat" grants are kept, newest first. */
const MAX_GRANT_THREADS = 200;

/**
 * "Allow for this chat" grants per thread. A thread may have no id until its
 * first run produces one, so a run starts under a temporary key and is adopted
 * by its thread id when the run ends, even when it was stopped. With a `file`,
 * grants are saved there so they survive a restart.
 *
 * @param {{file?: string}} options
 */
export function createGrantStore({ file = "" } = {}) {
  const byThread = new Map();
  const save = () => {
    if (!file) return;
    const entries = [...byThread.entries()]
      .filter(([id, grants]) => grants.size && !id.startsWith("run:"))
      .slice(-MAX_GRANT_THREADS)
      .map(([id, grants]) => [id, [...grants]]);
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(entries));
    } catch { /* Grants still apply for this session. */ }
  };
  class ThreadGrants extends Set {
    add(key) {
      const added = !this.has(key);
      super.add(key);
      if (added) save();
      return this;
    }
  }
  if (file) {
    try {
      for (const [id, keys] of JSON.parse(readFileSync(file, "utf8"))) {
        const scoped = (Array.isArray(keys) ? keys : []).filter(isScopedGrantKey);
        if (typeof id === "string" && scoped.length) byThread.set(id, new ThreadGrants(scoped));
      }
    } catch { /* No saved grants yet. */ }
  }
  return {
    for(key) {
      const id = String(key || "").trim();
      if (!id) return new Set();
      if (!byThread.has(id)) byThread.set(id, new ThreadGrants());
      return byThread.get(id);
    },
    adopt(fromKey, toKey) {
      const from = String(fromKey || "").trim();
      const to = String(toKey || "").trim();
      if (!from || !to || from === to || !byThread.has(from)) return;
      const merged = this.for(to);
      for (const grant of byThread.get(from)) Set.prototype.add.call(merged, grant);
      byThread.delete(from);
      save();
    },
    clear(key) {
      byThread.delete(String(key || "").trim());
      save();
    },
  };
}

const grantStores = new Map();

/** The shared chat grant store for one user data folder, saved beside Outpost's settings. */
export function chatGrantStore(userDataPath = "") {
  const file = userDataPath ? resolve(String(userDataPath), "chat-tool-grants.json") : "";
  if (!grantStores.has(file)) grantStores.set(file, createGrantStore({ file }));
  return grantStores.get(file);
}

/**
 * One chat's grants plus the user's saved "Always allow" keys. New answers go
 * to the chat set; removing a saved key in Settings takes effect on the next run.
 *
 * @param {Set<string>} chatGrants
 * @param {string[]} standingKeys
 */
export function withStandingGrants(chatGrants = new Set(), standingKeys = []) {
  const standing = new Set((Array.isArray(standingKeys) ? standingKeys : []).map((key) => currentToolName(key)).filter(isScopedGrantKey));
  return {
    has: (key) => chatGrants.has(key) || standing.has(key),
    add: (key) => chatGrants.add(key),
  };
}

/**
 * Whether this run asked for the shell sandbox. Every run has a shell; the
 * runtime still checks the platform can provide one.
 */
export function shellSandboxRequested(request = {}) {
  return request?.shellSandbox === true;
}

const SANDBOX_INSTRUCTION = " Shell commands run in a sandbox that can write only inside the working folder, temporary folders, and package caches. If a command fails with \"Operation not permitted\" because it must write elsewhere, run it again with dangerouslyDisableSandbox set to true; Outpost asks the user before it runs outside the sandbox.";

function askedEffects(profile, mode, { sandboxed = false } = {}) {
  const index = POLICY_MODES.indexOf(mode);
  const hidden = profile === PROFILE_AGENT ? new Set([EFFECT.GitCommit]) : new Set();
  if (!sandboxed) hidden.add(EFFECT.Unsandboxed);
  return Object.entries(PROFILE_TABLES[profile])
    .filter(([effect, row]) => row[index] === DECISION_ASK && EFFECT_LABELS[effect] && !hidden.has(effect))
    .map(([effect]) => EFFECT_LABELS[effect]);
}

/**
 * The prompt's description of the policy, generated from the decision table so
 * what the model is told cannot drift from what Outpost enforces.
 */
export function policyInstruction({ profile = PROFILE_AGENT, mode, scheduled = null, sandboxed = false } = {}) {
  const normalized = normalizeToolMode(mode);
  const folder = profile === PROFILE_FOLDER;
  const pauses = askedEffects(folder ? PROFILE_FOLDER : PROFILE_AGENT, normalized, { sandboxed }).join("; ");
  const git = (sandboxed ? SANDBOX_INSTRUCTION : "") + (!folder
    ? ""
    : scheduled?.allowGitWrites
      ? " This schedule may commit and push to the current branch: stage only the files this run changed, commit with a clear message, then push. Do not force push, amend, rebase, reset, discard changes, or switch branches; Outpost blocks those."
      : scheduled?.unattended
        ? " This schedule may not commit or push; leave the changes for the user to review in Outpost's Changes panel."
        : " Commit and push only when the user asks. Then stage only the files you changed, commit with a clear message, and push the current branch. Use other git commands, such as revert, cherry-pick, rebase, or a branch change, when the task needs them. Force pushes, hard resets, cleans, discarding changes, and deleting branches or tags count as destructive actions.");
  if (scheduled?.unattended) {
    return `Scheduled run: nobody is watching, so use tools without asking and do not call ask_user. Outpost denies anything that would need approval: ${pauses}. If a step is denied, skip it and say in the report what was not done. Do not send, publish, purchase, or delete anything outside Outpost unless the routine instructions ask for it.${git}`;
  }
  if (normalized === TOOL_MODE_REQUEST) {
    return `Ask for approval: call tools to do the work the user already requested. Do not ask them in chat to confirm that request. Outpost will pause the tool for Allow or Deny; wait for that answer, then continue. Outpost pauses for: ${pauses}. Use ask_user when a preference or scope choice would change the work, and whenever you end a turn waiting on the user.${git}`;
  }
  if (normalized === TOOL_MODE_FULL) {
    return `Full access: use tools without asking, including files and the internet. Outpost still pauses for: ${pauses}. Do not send, publish, purchase, or delete anything outside Outpost unless the user explicitly asked.${git}`;
  }
  return `Approve for me: use tools without asking. Do not ask the user to confirm work they already requested. Outpost pauses only for: ${pauses}. If a tool is denied, do not retry it another way; continue without it or explain what is blocked.${git}`;
}

export * from "../../src/toolPolicyTable.js";
