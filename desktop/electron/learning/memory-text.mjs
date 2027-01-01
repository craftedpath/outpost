/**
 * Text helpers for memory: which entries a question is about, which entries overlap, what part of a
 * thread is new, and the memory text a run starts with. Pure functions with no storage or model calls.
 */
const STOP_WORDS = new Set("a about after all also an and any are as at be because been before but by can could did do does done for from get got had has have he her here him his how i if in into is it its just like made make may me more most my new no not now of on one only or other our out over she should so some such than that the their them then there these they this to too up us use used using very was we were what when where which while who will with would you your user".split(" "));
const NAME_WEIGHT = 3;
const DESCRIPTION_WEIGHT = 2;
const INDEX_LENGTH = 12_000;
const RELATED_SHARE = 0.6;
const DESCRIPTION_LENGTH = 220;

export function memoryWords(value) {
  return (String(value || "").toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])
    .filter((word) => word.length > 1 && !STOP_WORDS.has(word))
    .map((word) => (word.length > 4 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word));
}

function weightedWords(entry) {
  const counts = new Map();
  const add = (value, weight) => {
    for (const word of memoryWords(value)) counts.set(word, (counts.get(word) || 0) + weight);
  };
  add(entry.name, NAME_WEIGHT);
  add(entry.description, DESCRIPTION_WEIGHT);
  add(entry.content, 1);
  return counts;
}

/** Word statistics over a set of entries, for ranking them against a question or each other. */
export function createMemoryIndex(entries = []) {
  const documents = entries.map((entry) => {
    const words = weightedWords(entry);
    return { entry, words, length: [...words.values()].reduce((sum, count) => sum + count, 0) };
  });
  const frequency = new Map();
  for (const { words } of documents) for (const word of words.keys()) frequency.set(word, (frequency.get(word) || 0) + 1);
  const average = documents.reduce((sum, item) => sum + item.length, 0) / (documents.length || 1) || 1;
  const rarity = (word) => Math.log(1 + (documents.length - (frequency.get(word) || 0) + 0.5) / ((frequency.get(word) || 0) + 0.5));
  for (const item of documents) item.norm = Math.sqrt([...item.words.keys()].reduce((sum, word) => sum + rarity(word) ** 2, 0)) || 1;
  const byId = new Map(documents.map((item) => [item.entry.id, item]));

  return {
    /** Entries that share words with the question, best first (BM25). */
    search(query, limit = Infinity) {
      const wanted = [...new Set(memoryWords(query))].filter((word) => frequency.has(word));
      if (!wanted.length) return [];
      return documents.map(({ entry, words, length }) => ({
        entry,
        score: wanted.reduce((sum, word) => {
          const count = words.get(word) || 0;
          return count ? sum + rarity(word) * (count * 2.2) / (count + 1.2 * (0.25 + 0.75 * length / average)) : sum;
        }, 0),
      })).filter((item) => item.score > 0).sort((a, b) => b.score - a.score).slice(0, limit);
    },

    /** Entries about the same thing as one entry, closest first. The score is 0 to 1. */
    similar(id, minimum = 0) {
      const target = byId.get(id);
      if (!target) return [];
      return documents.filter((item) => item !== target).map((item) => {
        const [small, large] = item.words.size < target.words.size ? [item, target] : [target, item];
        let shared = 0;
        for (const word of small.words.keys()) if (large.words.has(word)) shared += rarity(word) ** 2;
        return { entry: item.entry, score: shared / (item.norm * target.norm) };
      }).filter((item) => item.score >= minimum).sort((a, b) => b.score - a.score);
    },
  };
}

function shortDate(iso) {
  const parsed = new Date(iso || "");
  return Number.isNaN(parsed.getTime()) ? "" : parsed.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function clipText(value, length) {
  const text = String(value || "").trim();
  return text.length <= length ? text : `${text.slice(0, length - 1).trimEnd()}…`;
}

function indexLine(entry) {
  const date = shortDate(entry.updated_at);
  return `- ${entry.name} [${entry.type}] ${clipText(entry.description, DESCRIPTION_LENGTH)}${date ? ` (${date})` : ""}`;
}

/**
 * The memory a run starts with: rules in full, then one line each for the entries closest to what the
 * thread is about, then the newest. It only ever drops whole lines, and says how to find the rest.
 */
export function renderMemoryText(rows = [], { query = "", today = "", recordId = "", maxLength = INDEX_LENGTH } = {}) {
  const parts = [];
  const pinned = rows.filter((row) => row.pinned);
  if (pinned.length) {
    parts.push("Always follow:");
    for (const entry of pinned) {
      const date = shortDate(entry.updated_at);
      parts.push(`### ${entry.name} (${entry.type}${date ? `, ${date}` : ""})\n${entry.content}`);
    }
  }
  const rest = rows.filter((row) => !row.pinned && !(row.expires_on && today && row.expires_on < today));
  if (!rest.length) return parts.join("\n\n").trim();

  const scope = recordId ? ` record_id=${recordId}` : "";
  const lines = [`Read in full with outpost-memory action=read name=<name>${scope}:`];
  const listed = new Set();
  let length = 0;
  const list = (entries, limit) => {
    for (const entry of entries) {
      if (listed.has(entry.id)) continue;
      const line = indexLine(entry);
      if (length + line.length > limit) break;
      lines.push(line);
      listed.add(entry.id);
      length += line.length + 1;
    }
  };
  const everything = rest.reduce((sum, entry) => sum + indexLine(entry).length + 1, 0) <= maxLength;
  if (!everything && query) list(createMemoryIndex(rest).search(query).map((item) => item.entry), maxLength * RELATED_SHARE);
  list(rest, maxLength);
  const hidden = rest.length - listed.size;
  if (hidden) lines.push(`- ${hidden} more ${hidden === 1 ? "entry is" : "entries are"} not listed here. Find them with outpost-memory action=search query=<words>${scope}.`);
  parts.push(lines.join("\n"));
  return parts.join("\n\n").trim();
}

const BLOCK_BREAK = /\n\n(?=(?:User|Assistant): )/;

export function threadBlocks(excerpt) {
  return String(excerpt || "").split(BLOCK_BREAK).map((block) => block.trim()).filter(Boolean);
}

/** The messages in `next` that `seen` does not already hold. Excerpts are tails of one thread, so they overlap. */
export function newThreadBlocks(seen = [], next = []) {
  if (!seen.length) return next;
  const last = next.lastIndexOf(seen.at(-1));
  if (last >= 0) return next.slice(last + 1);
  const known = new Set(seen);
  // The first block may have lost its start when the excerpt was cut to length.
  return next.filter((block, index) => !known.has(block) && !(index === 0 && seen.some((item) => item.endsWith(block))));
}

/** Fits a long thread into a budget. What the user said goes last, because that is what teaches. */
export function fitThreadBlocks(blocks = [], maxLength = 24_000) {
  const kept = [...blocks];
  const total = () => kept.reduce((sum, block) => sum + (block ? block.length + 2 : 0), 0);
  const shrink = (matches, change) => {
    for (let index = 0; index < kept.length && total() > maxLength; index += 1) if (kept[index] && matches(kept[index])) kept[index] = change(kept[index]);
  };
  const fromAssistant = (block) => !block.startsWith("User: ");
  shrink(fromAssistant, (block) => clipText(block, 600));
  shrink(fromAssistant, () => "");
  shrink(() => true, () => "");
  return kept.filter(Boolean);
}
