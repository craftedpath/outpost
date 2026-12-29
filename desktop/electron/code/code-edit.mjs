/**
 * Edit helpers for Fireworks/OpenRouter Code runs.
 *
 * The search/replace ladder is rewritten from OpenCode (MIT), which cites
 * Cline and Gemini CLI. Do not vendor OpenCode prompts or family files.
 */

import { CodeHarnessError } from "./code-errors.mjs";

export const DEFAULT_READ_LIMIT = 2000;
export const MAX_LINE_LENGTH = 2000;
export const COMMAND_HEAD_CHARS = 80_000;
export const COMMAND_TAIL_CHARS = 80_000;
export const MAX_EDIT_DIFF_LINES = 80;

const UTF8_BOM = "\uFEFF";
const SINGLE_CANDIDATE_SIMILARITY_THRESHOLD = 0.65;

export function splitBom(text) {
  const value = String(text ?? "");
  if (value.startsWith(UTF8_BOM)) return { bom: UTF8_BOM, text: value.slice(UTF8_BOM.length) };
  return { bom: "", text: value };
}

export function joinBom(text, bom) {
  return `${bom || ""}${text}`;
}

export function detectLineEnding(text) {
  return String(text ?? "").includes("\r\n") ? "\r\n" : "\n";
}

export function normalizeLineEndings(text) {
  return String(text ?? "").replaceAll("\r\n", "\n");
}

export function convertToLineEnding(text, ending) {
  const value = normalizeLineEndings(text);
  return ending === "\r\n" ? value.replaceAll("\n", "\r\n") : value;
}

function countOccurrences(haystack, find) {
  if (!find) return 0;
  return haystack.split(find).length - 1;
}

function unescapeString(value) {
  return String(value).replace(/\\(n|t|r|'|"|`|\\|\n|\$)/g, (match, captured) => {
    if (captured === "n") return "\n";
    if (captured === "t") return "\t";
    if (captured === "r") return "\r";
    if (captured === "\\") return "\\";
    if (captured === "\n") return "\n";
    if (captured === "$") return "$";
    if ('\'"`'.includes(captured)) return captured;
    return match;
  });
}

function levenshtein(left, right) {
  if (left === "" || right === "") return Math.max(left.length, right.length);
  const rows = Array.from({ length: left.length + 1 }, (_, index) => {
    const row = new Array(right.length + 1);
    row[0] = index;
    return row;
  });
  for (let column = 0; column <= right.length; column += 1) rows[0][column] = column;
  for (let i = 1; i <= left.length; i += 1) {
    for (let j = 1; j <= right.length; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
    }
  }
  return rows[left.length][right.length];
}

function lineSimilarity(left, right) {
  const max = Math.max(left.length, right.length);
  if (!max) return 1;
  return 1 - levenshtein(left, right) / max;
}

function spanForLines(lines, start, count) {
  let index = 0;
  for (let line = 0; line < start; line += 1) index += lines[line].length + 1;
  let end = index;
  for (let line = 0; line < count; line += 1) {
    end += lines[start + line].length;
    if (line < count - 1) end += 1;
  }
  return { start: index, end };
}

function* lineTrimmedMatches(content, find) {
  const originalLines = content.split("\n");
  const searchLines = find.split("\n");
  if (searchLines.at(-1) === "") searchLines.pop();
  if (!searchLines.length) return;
  for (let index = 0; index <= originalLines.length - searchLines.length; index += 1) {
    const matches = searchLines.every((line, offset) => originalLines[index + offset].trim() === line.trim());
    if (!matches) continue;
    const span = spanForLines(originalLines, index, searchLines.length);
    yield content.slice(span.start, span.end);
  }
}

function* whitespaceNormalizedMatches(content, find) {
  const normalize = (text) => text.replace(/\s+/g, " ").trim();
  const normalizedFind = normalize(find);
  const lines = content.split("\n");
  for (const line of lines) {
    if (normalize(line) === normalizedFind) {
      yield line;
      continue;
    }
    if (!normalizedFind || !normalize(line).includes(normalizedFind)) continue;
    const words = find.trim().split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    const pattern = words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
    try {
      const match = line.match(new RegExp(pattern));
      if (match) yield match[0];
    } catch {
      // Invalid pattern — skip this line.
    }
  }
  const findLines = find.split("\n");
  if (findLines.length < 2) return;
  for (let index = 0; index <= lines.length - findLines.length; index += 1) {
    const block = lines.slice(index, index + findLines.length).join("\n");
    if (normalize(block) === normalizedFind) yield block;
  }
}

function dedent(text) {
  const lines = text.split("\n");
  const indents = lines
    .filter((line) => line.trim().length)
    .map((line) => (line.match(/^(\s*)/)?.[1].length ?? 0));
  const min = indents.length ? Math.min(...indents) : 0;
  return lines.map((line) => (line.trim().length ? line.slice(min) : line)).join("\n");
}

function* indentationFlexibleMatches(content, find) {
  const normalizedFind = dedent(find);
  const contentLines = content.split("\n");
  const findLines = find.split("\n");
  for (let index = 0; index <= contentLines.length - findLines.length; index += 1) {
    const block = contentLines.slice(index, index + findLines.length).join("\n");
    if (dedent(block) === normalizedFind) yield block;
  }
}

function* escapeNormalizedMatches(content, find) {
  const unescaped = unescapeString(find);
  if (content.includes(unescaped)) yield unescaped;
  const lines = content.split("\n");
  const findLines = unescaped.split("\n");
  for (let index = 0; index <= lines.length - findLines.length; index += 1) {
    const block = lines.slice(index, index + findLines.length).join("\n");
    if (unescapeString(block) === unescaped) yield block;
  }
}

function* trimmedBoundaryMatches(content, find) {
  const trimmed = find.trim();
  if (trimmed === find) return;
  if (content.includes(trimmed)) yield trimmed;
  const lines = content.split("\n");
  const findLines = find.split("\n");
  for (let index = 0; index <= lines.length - findLines.length; index += 1) {
    const block = lines.slice(index, index + findLines.length).join("\n");
    if (block.trim() === trimmed) yield block;
  }
}

function* blockAnchorMatches(content, find) {
  const originalLines = content.split("\n");
  const searchLines = find.split("\n");
  if (searchLines.at(-1) === "") searchLines.pop();
  if (searchLines.length < 3) return;
  const first = searchLines[0].trim();
  const last = searchLines.at(-1).trim();
  const expected = searchLines.length;
  const maxDelta = Math.max(1, Math.floor(expected * 0.25));
  const candidates = [];
  for (let start = 0; start < originalLines.length; start += 1) {
    if (originalLines[start].trim() !== first) continue;
    for (let end = start + 2; end < originalLines.length; end += 1) {
      if (originalLines[end].trim() !== last) continue;
      if (Math.abs(end - start + 1 - expected) <= maxDelta) candidates.push({ start, end });
      break;
    }
  }
  const score = ({ start, end }) => {
    const actual = end - start + 1;
    const middle = Math.min(expected - 2, actual - 2);
    if (middle <= 0) return 1;
    let similarity = 0;
    for (let offset = 1; offset <= middle; offset += 1) {
      similarity += lineSimilarity(originalLines[start + offset].trim(), searchLines[offset].trim());
    }
    return similarity / middle;
  };
  const ranked = candidates
    .map((candidate) => ({ ...candidate, similarity: score(candidate) }))
    .filter((candidate) => candidate.similarity >= SINGLE_CANDIDATE_SIMILARITY_THRESHOLD)
    .sort((left, right) => right.similarity - left.similarity);
  if (!ranked.length) return;
  const { start, end } = ranked[0];
  const span = spanForLines(originalLines, start, end - start + 1);
  yield content.slice(span.start, span.end);
}

const FUZZY_MATCHERS = [
  lineTrimmedMatches,
  whitespaceNormalizedMatches,
  indentationFlexibleMatches,
  escapeNormalizedMatches,
  trimmedBoundaryMatches,
  blockAnchorMatches,
];

function isDisproportionateMatch(search, oldString) {
  const oldLines = oldString.split("\n").length;
  const searchLines = search.split("\n").length;
  if (searchLines >= Math.max(oldLines + 3, oldLines * 2)) return true;
  if (oldLines === 1) return false;
  return search.trim().length > Math.max(oldString.trim().length + 500, oldString.trim().length * 4);
}

function uniqueSpans(content, search) {
  const spans = [];
  let from = 0;
  while (from <= content.length) {
    const index = content.indexOf(search, from);
    if (index === -1) break;
    spans.push({ index, length: search.length, search });
    from = index + Math.max(search.length, 1);
  }
  return spans;
}

function findUniqueFuzzy(content, find) {
  let ambiguous = false;
  for (const matcher of FUZZY_MATCHERS) {
    const seen = new Map();
    for (const search of matcher(content, find)) {
      for (const span of uniqueSpans(content, search)) {
        seen.set(`${span.index}:${span.length}`, span);
      }
    }
    if (seen.size === 1) {
      const match = [...seen.values()][0];
      if (isDisproportionateMatch(match.search, find)) {
        throw new CodeHarnessError(
          "The matched span is much larger than old_string. Re-read the file and pass the exact snippet to replace.",
          { code: "DISPROPORTIONATE" },
        );
      }
      return match;
    }
    if (seen.size > 1) ambiguous = true;
  }
  if (ambiguous) {
    throw new CodeHarnessError("old_string matched more than once. Pass replace_all or a more specific snippet.", { code: "AMBIGUOUS_REPLACE" });
  }
  return null;
}

export function applySearchReplace(contents, { old_string, new_string, replace_all = false } = {}) {
  const { bom, text: haystack } = splitBom(contents);
  const ending = detectLineEnding(haystack);
  const find = convertToLineEnding(normalizeLineEndings(String(old_string ?? "")), ending);
  const next = convertToLineEnding(normalizeLineEndings(String(new_string ?? "")), ending);
  if (!find) throw new CodeHarnessError("old_string is required.", { code: "EMPTY_REPLACE" });
  if (find === next) throw new CodeHarnessError("old_string and new_string are the same.", { code: "NOOP_REPLACE" });

  const exact = countOccurrences(haystack, find);
  if (exact === 1 || (exact > 1 && replace_all)) {
    const updated = replace_all ? haystack.split(find).join(next) : haystack.replace(find, next);
    return joinBom(updated, bom);
  }
  if (exact > 1) {
    throw new CodeHarnessError(`old_string matched ${exact} times. Pass replace_all or a more specific snippet.`, { code: "AMBIGUOUS_REPLACE" });
  }

  const match = findUniqueFuzzy(haystack, find);
  if (!match) {
    throw new CodeHarnessError(
      "old_string was not found in that file. Re-read it and copy the exact snippet, including indentation.",
      { code: "NO_MATCH" },
    );
  }
  return joinBom(haystack.slice(0, match.index) + next + haystack.slice(match.index + match.length), bom);
}

export function describeEdit(before, after, relativePath) {
  const previous = String(before ?? "");
  const next = String(after ?? "");
  const previousLines = previous.split("\n");
  const nextLines = next.split("\n");
  let start = 0;
  while (start < previousLines.length && start < nextLines.length && previousLines[start] === nextLines[start]) start += 1;
  let previousEnd = previousLines.length - 1;
  let nextEnd = nextLines.length - 1;
  while (previousEnd >= start && nextEnd >= start && previousLines[previousEnd] === nextLines[nextEnd]) {
    previousEnd -= 1;
    nextEnd -= 1;
  }
  const removed = previousLines.slice(start, previousEnd + 1);
  const added = nextLines.slice(start, nextEnd + 1);
  const header = `Updated ${relativePath} (+${added.length}/-${removed.length}).`;
  if (!removed.length && !added.length) return header;
  const hunk = [
    "@@",
    ...removed.slice(0, MAX_EDIT_DIFF_LINES).map((line) => `-${line}`),
    ...added.slice(0, MAX_EDIT_DIFF_LINES).map((line) => `+${line}`),
  ];
  const omitted = Math.max(0, removed.length - MAX_EDIT_DIFF_LINES) + Math.max(0, added.length - MAX_EDIT_DIFF_LINES);
  if (omitted) hunk.push(`… ${omitted} more lines omitted`);
  return `${header}\n${hunk.join("\n")}`;
}

export function numberedFile(text, { offset = 1, limit = DEFAULT_READ_LIMIT } = {}) {
  const lines = String(text ?? "").split("\n");
  if (lines.length === 1 && lines[0] === "") {
    return { text: "(empty file)", truncated: false, totalLines: 0 };
  }
  const start = Math.max(1, Number(offset) || 1);
  const count = Number(limit) > 0 ? Number(limit) : DEFAULT_READ_LIMIT;
  if (start > lines.length) {
    throw new CodeHarnessError(`offset ${start} is past the end of this file (${lines.length} lines).`, { code: "OFFSET_RANGE" });
  }
  const slice = lines.slice(start - 1, start - 1 + count);
  const body = slice.map((line, index) => {
    const clipped = line.length > MAX_LINE_LENGTH ? `${line.slice(0, MAX_LINE_LENGTH)}... (line truncated)` : line;
    return `${String(start + index).padStart(4, " ")}|${clipped}`;
  }).join("\n");
  const last = start + slice.length - 1;
  const truncated = last < lines.length;
  const footer = truncated
    ? `Showing lines ${start}-${last} of ${lines.length}. Use offset=${last + 1} to continue.`
    : `End of file — ${lines.length} lines.`;
  return { text: `${body}\n\n[${footer}]`, truncated, totalLines: lines.length };
}

export function nearbyNames(names, query, { limit = 3 } = {}) {
  const needle = String(query || "").toLowerCase();
  if (!needle) return [];
  const stem = needle.replace(/\.[^.]+$/, "");
  return (Array.isArray(names) ? names : [])
    .filter((name) => {
      const value = String(name || "").toLowerCase();
      const valueStem = value.replace(/\.[^.]+$/, "");
      return value.includes(needle)
        || needle.includes(value)
        || (stem.length >= 2 && valueStem === stem)
        || (stem.length >= 3 && (value.startsWith(stem) || needle.startsWith(valueStem)));
    })
    .slice(0, Math.max(1, Number(limit) || 3));
}

export function clipCommandOutput(text, {
  max = COMMAND_HEAD_CHARS + COMMAND_TAIL_CHARS,
  head = COMMAND_HEAD_CHARS,
  tail = COMMAND_TAIL_CHARS,
} = {}) {
  const value = String(text ?? "");
  if (value.length <= max) return value;
  const omitted = value.length - head - tail;
  return `${value.slice(0, head)}\n\n[...truncated ${omitted} characters...]\n\n${value.slice(-tail)}`;
}

export function looksBinary(bytesOrText) {
  if (typeof bytesOrText === "string") return bytesOrText.includes("\0");
  if (!bytesOrText || !bytesOrText.length) return false;
  let nonPrintable = 0;
  const sample = Math.min(bytesOrText.length, 4096);
  for (let index = 0; index < sample; index += 1) {
    const code = bytesOrText[index];
    if (code === 0) return true;
    if (code < 9 || (code > 13 && code < 32)) nonPrintable += 1;
  }
  return nonPrintable / sample > 0.3;
}
