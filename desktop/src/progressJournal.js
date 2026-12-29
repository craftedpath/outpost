const PLACEHOLDER_THOUGHT = /^(working[.…]*|orienting to the task[.…]*|taking the next step\.?)$/i;

export function isThoughtPlaceholder(text = "") {
  const value = String(text || "").trim();
  return !value || PLACEHOLDER_THOUGHT.test(value);
}

export function appendThought(thoughts = [], text = "") {
  const incoming = String(text || "").trim();
  if (isThoughtPlaceholder(incoming)) return Array.isArray(thoughts) ? thoughts : [];
  const current = Array.isArray(thoughts) ? thoughts : [];
  const last = current.at(-1) || "";
  if (incoming === last) return current;
  if (last && incoming.startsWith(last)) return [...current.slice(0, -1), incoming];
  if (last && last.startsWith(incoming)) return current;
  return [...current, incoming].slice(-8);
}

export function classifyProgressActivity(activity = {}) {
  const kind = String(activity.kind || "").toLowerCase();
  const hay = `${activity.label || ""} ${activity.name || ""}`.toLowerCase();
  if (kind === "search" || /\b(grep|web_search|web search|search the web|read page)\b/.test(hay)) return "search";
  if (/\b(wrote file|edited file|updated files|search_replace|write_file|file_change|\bedit\b|\bwrite\b)\b/.test(hay)) return "edit";
  if (/\b(read file|listed folder|list_dir|glob|explore|\bread\b|\bls\b|\bfind\b)\b/.test(hay)) return "explore";
  if (kind === "command" || /\b(ran command|run_command|linux terminal|bash|terminal)\b/.test(hay)) return "command";
  if (kind === "skill") return "skill";
  return "tool";
}

function uniqueActivityCount(activities, type) {
  const matches = activities.filter((activity) => classifyProgressActivity(activity) === type);
  const keys = matches.map((activity) => String(activity.detail || activity.id || "").trim()).filter(Boolean);
  return new Set(keys).size || matches.length;
}

export function summarizeProgress(activities = [], { insertions = 0, working = false } = {}) {
  const current = Array.isArray(activities) ? activities : [];
  const explore = uniqueActivityCount(current, "explore");
  const search = uniqueActivityCount(current, "search");
  const command = uniqueActivityCount(current, "command");
  const edit = uniqueActivityCount(current, "edit");
  const parts = [];
  if (working && edit) parts.push(`Editing ${edit} ${edit === 1 ? "file" : "files"}`);
  if (explore) {
    const explored = `${explore} ${explore === 1 ? "file" : "files"}`;
    parts.push(parts.length ? `explored ${explored}` : `Explored ${explored}`);
  }
  if (search) parts.push(`${search} ${search === 1 ? "search" : "searches"}`);
  if (command) parts.push(`ran ${command} ${command === 1 ? "command" : "commands"}`);
  return {
    text: parts.join(", "),
    insertions: Math.max(0, Number(insertions) || 0),
    counts: { explore, search, command, edit },
  };
}

export function buildProgressJournal({
  activities = [],
  working = false,
  insertions = 0,
} = {}) {
  const entries = [];
  const summary = summarizeProgress(activities, { insertions, working });
  if (summary.text) {
    entries.push({
      kind: working && summary.counts.edit ? "live" : "summary",
      text: summary.text,
      insertions: summary.insertions,
    });
  }
  if (working) entries.push({ kind: "status", text: "Thinking..." });
  return entries;
}
