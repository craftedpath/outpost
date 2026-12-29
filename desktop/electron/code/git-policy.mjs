const GIT_WRITE_REASON = "Do not run git write commands from here. The user reviews, commits, and pushes from Outpost's Changes panel.";

const WRITE_SUBCOMMANDS = new Set([
  "commit", "push", "pull", "rebase", "merge", "reset", "clean", "checkout", "switch",
  "restore", "cherry-pick", "revert", "am",
]);
const GLOBAL_OPTIONS_WITH_VALUE = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--super-prefix", "--config-env"]);
const COMMAND_WRAPPERS = new Set(["command", "builtin", "exec", "env", "sudo", "doas", "time", "timeout", "gtimeout", "nohup", "nice", "xargs"]);
const WRAPPER_OPTIONS_WITH_VALUE = {
  env: ["-u", "--unset", "-C", "--chdir"],
  exec: ["-a"],
  gtimeout: ["-k", "--kill-after", "-s", "--signal"],
  nice: ["-n", "--adjustment"],
  sudo: ["-u", "--user", "-g", "--group"],
  timeout: ["-k", "--kill-after", "-s", "--signal"],
  xargs: ["-I", "-L", "-n", "-P", "-d", "-E", "-s"],
};
/** Shells whose `-c` text is itself a command. */
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish"]);
const SHELL_OPTIONS_WITH_VALUE = new Set(["-o", "+o", "-O", "+O", "--rcfile", "--init-file"]);
const BRANCH_WRITE_FLAGS = /^(?:-d|-D|-m|-M|-c|-C|-f|-u|--delete|--move|--copy|--force|--set-upstream-to(?:=.*)?|--unset-upstream|--edit-description)$/;
const BRANCH_LISTING_FLAGS = /^(?:-l|--list|-a|--all|-r|--remotes|-v|-vv|--verbose|--show-current|--contains|--no-contains|--merged|--no-merged|--points-at|--sort(?:=.*)?|--format(?:=.*)?)$/;
const TAG_LISTING_FLAGS = /^(?:-l|--list|-n\d*|-v|--verify|--contains|--no-contains|--merged|--no-merged|--points-at|--sort(?:=.*)?|--format(?:=.*)?)$/;

/**
 * Split a shell command into simple commands, each a list of words. Quoted text
 * stays inside its word, so `echo "git commit"` never looks like a git call.
 * Command substitutions, and the commands inside `bash -c "..."` and `eval`, are
 * returned as extra commands, so wrapping a command never hides it.
 *
 * @returns {string[][]}
 */
export function shellCommands(command) {
  const source = String(command || "");
  const commands = [];
  const nested = [];
  let words = [];
  let word = "";
  let hasWord = false;
  let quote = "";

  const endWord = () => {
    if (hasWord) words.push(word);
    word = "";
    hasWord = false;
  };
  const endCommand = () => {
    endWord();
    if (words.length) commands.push(words);
    words = [];
  };

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quote === "'") {
      if (char === "'") quote = "";
      else word += char;
      continue;
    }
    if (char === "\\" && index + 1 < source.length) {
      word += source[index + 1];
      hasWord = true;
      index += 1;
      continue;
    }
    if (char === "`" || (char === "$" && source[index + 1] === "(")) {
      const open = char === "`" ? 1 : 2;
      const close = char === "`" ? source.indexOf("`", index + 1) : matchingParen(source, index + 1);
      const end = close === -1 ? source.length : close;
      nested.push(source.slice(index + open, end));
      word += "$()";
      hasWord = true;
      index = end;
      continue;
    }
    if (quote === '"') {
      if (char === '"') quote = "";
      else word += char;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      hasWord = true;
      continue;
    }
    if (char === "\n" || char === ";" || char === "|" || char === "&" || char === "(" || char === ")" || char === "{" || char === "}") {
      endCommand();
      continue;
    }
    if (/\s/.test(char)) {
      endWord();
      continue;
    }
    word += char;
    hasWord = true;
  }
  endCommand();
  const inline = commands.map(inlineShellScript).filter(Boolean);
  return [...commands, ...[...nested, ...inline].flatMap((inner) => shellCommands(inner))];
}

/**
 * The command text a shell or `eval` was handed inline, such as the quoted part
 * of `bash -lc "npm test"`, or null when the words run no inline text.
 */
export function inlineShellScript(words) {
  const [program, ...args] = commandWords(words);
  const name = baseName(program);
  if (name === "eval") return args.filter((arg, index) => index > 0 || arg !== "--").join(" ") || null;
  if (!SHELLS.has(name)) return null;
  let inline = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg.startsWith("--command=")) return arg.slice("--command=".length);
    if (arg !== "--" && !/^[-+]/.test(arg)) return inline ? arg : null;
    if (arg === "--command" || /^-[a-zA-Z]*c[a-zA-Z]*$/.test(arg)) inline = true;
    if (SHELL_OPTIONS_WITH_VALUE.has(arg)) index += 1;
  }
  return null;
}

function matchingParen(source, openIndex) {
  let depth = 0;
  for (let index = openIndex; index < source.length; index += 1) {
    if (source[index] === "(") depth += 1;
    if (source[index] === ")") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

/**
 * Drop leading `VAR=value` assignments and wrappers such as `env` or `sudo`.
 */
export function commandWords(words = []) {
  let index = 0;
  while (index < words.length) {
    const word = words[index];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) index += 1;
    else if (COMMAND_WRAPPERS.has(baseName(word))) {
      const wrapper = baseName(word);
      index += 1;
      while (index < words.length && words[index].startsWith("-")) {
        index += WRAPPER_OPTIONS_WITH_VALUE[wrapper]?.includes(words[index]) ? 2 : 1;
      }
      // `timeout` names its limit before the command it runs.
      if (wrapper.endsWith("timeout")) index += 1;
    } else break;
  }
  return words.slice(index);
}

export function baseName(word) {
  return String(word || "").split("/").pop();
}

function gitSubcommand(words) {
  const [program, ...rest] = commandWords(words);
  if (baseName(program) !== "git") return null;
  let index = 0;
  while (index < rest.length && rest[index].startsWith("-")) {
    index += GLOBAL_OPTIONS_WITH_VALUE.has(rest[index]) ? 2 : 1;
  }
  return { name: rest[index] || "", args: rest.slice(index + 1) };
}

function isGitWrite({ name, args }) {
  if (WRITE_SUBCOMMANDS.has(name)) return true;
  if (name === "stash") return !["list", "show"].includes(args[0] || "push");
  if (name === "branch") {
    if (args.some((arg) => BRANCH_WRITE_FLAGS.test(arg))) return true;
    return args.length > 0 && !args.some((arg) => BRANCH_LISTING_FLAGS.test(arg));
  }
  if (name === "tag") return args.length > 0 && !args.some((arg) => TAG_LISTING_FLAGS.test(arg));
  return false;
}

export function blockedGitCommand(command) {
  const writes = shellCommands(command).some((words) => {
    const git = gitSubcommand(words);
    return git ? isGitWrite(git) : false;
  });
  return writes ? GIT_WRITE_REASON : "";
}

const CHAT_GIT_REASON = "This git command goes beyond committing and pushing the current branch.";
const SCHEDULED_GIT_REASON = "Scheduled runs can only commit and push to the current branch. Force pushes, history rewrites, discarding changes, and branch changes stay blocked.";
const PUSH_BLOCKED_FLAGS = /^(?:-f|--force(?:-with-lease(?:=.*)?|-if-includes)?|-d|--delete|--mirror|--all|--branches|--tags|--prune)$/;
const PULL_BLOCKED_FLAGS = /^(?:-r|--rebase(?:=.*)?|-f|--force)$/;
const STASH_ALLOWED = new Set(["push", "pop", "apply", "list", "show"]);

/**
 * The git writes an agent may make: commit, push the current branch, pull
 * without rebasing, and stash. A Code chat may run them when the user asks, and
 * a codebase schedule may when it allows commits and pushes. Everything else
 * that rewrites history, discards work, or moves branches stays blocked.
 */
function isCurrentBranchGitWrite({ name, args }) {
  if (name === "commit") return !args.some((arg) => arg === "--amend" || arg.startsWith("--fixup") || arg.startsWith("--squash"));
  if (name === "push") {
    if (args.some((arg) => PUSH_BLOCKED_FLAGS.test(arg))) return false;
    return !args.filter((arg) => !arg.startsWith("-")).some((arg) => arg.startsWith("+") || arg.includes(":"));
  }
  if (name === "pull") return !args.some((arg) => PULL_BLOCKED_FLAGS.test(arg));
  if (name === "stash") return STASH_ALLOWED.has(args[0] || "push");
  return false;
}

function hasUnsafeGitWrite(command) {
  return shellCommands(command).some((words) => {
    const git = gitSubcommand(words);
    return git ? isGitWrite(git) && !isCurrentBranchGitWrite(git) : false;
  });
}

/**
 * Why `command` is more than a commit, current-branch push, plain pull, or
 * stash, or "" when it is not. A chat may still run it, as a git change or,
 * when it discards work, as a destructive action; a scheduled run may not.
 */
export function blockedChatGitCommand(command) {
  return hasUnsafeGitWrite(command) ? CHAT_GIT_REASON : "";
}

const DISCARD_PUSH_FLAGS = /^(?:-f|--force(?:-with-lease(?:=.*)?|-if-includes)?|-d|--delete|--mirror|--prune)$/;
const DISCARD_RESET_FLAGS = /^(?:--hard|--merge|--keep)$/;
const DISCARD_BRANCH_FLAGS = /^(?:-d|-D|-f|-M|-C|--delete|--force)$/;
const DISCARD_SWITCH_FLAGS = /^(?:-f|--force|--discard-changes|-C|--force-create)$/;

/**
 * Git writes that throw away uncommitted work, delete branches or tags, or
 * rewrite the remote. History rewrites that stay local, such as a rebase or an
 * amend, can be undone from the reflog and are not counted here.
 */
function discardsWork({ name, args }) {
  const operands = args.filter((arg) => !arg.startsWith("-"));
  if (name === "push") return args.some((arg) => DISCARD_PUSH_FLAGS.test(arg)) || operands.some((arg) => arg.startsWith("+") || arg.startsWith(":"));
  if (name === "reset") return args.some((arg) => DISCARD_RESET_FLAGS.test(arg));
  if (name === "clean") return !args.some((arg) => arg === "-n" || arg === "--dry-run");
  if (name === "checkout") return args.some((arg) => arg === "--" || arg === "." || arg === "-f" || arg === "--force" || arg === "-p" || arg === "--patch") || operands.length > 1;
  if (name === "restore") return !args.includes("--staged") || args.some((arg) => arg === "--worktree" || arg === "-W");
  if (name === "switch") return args.some((arg) => DISCARD_SWITCH_FLAGS.test(arg));
  if (name === "branch") return args.some((arg) => DISCARD_BRANCH_FLAGS.test(arg));
  if (name === "tag") return args.some((arg) => arg === "-d" || arg === "--delete" || arg === "-f" || arg === "--force");
  if (name === "stash") return ["drop", "clear"].includes(args[0]);
  return false;
}

/** Whether `command` makes a git write that discards work or rewrites the remote. */
export function gitDiscardsWork(command) {
  return shellCommands(command).some((words) => {
    const git = gitSubcommand(words);
    return git ? isGitWrite(git) && discardsWork(git) : false;
  });
}

/**
 * Why a scheduled run that may commit and push still cannot run `command`, or
 * "" when every git write in it is allowed.
 */
export function blockedScheduledGitCommand(command) {
  return hasUnsafeGitWrite(command) ? SCHEDULED_GIT_REASON : "";
}
