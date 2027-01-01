/**
 * Moves an approved change onto a text that changed since it was written, line by line. Returns null
 * when any part has no single obvious place, so the caller can ask again instead of guessing.
 */
const CONTEXT_LINES = 2;

/** The changed line ranges between two texts, as positions in `before` plus the replacement lines. */
function changedRanges(before, after) {
  const lengths = Array.from({ length: before.length + 1 }, () => new Uint32Array(after.length + 1));
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      lengths[i][j] = before[i] === after[j] ? lengths[i + 1][j + 1] + 1 : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
    }
  }
  const ranges = [];
  let i = 0;
  let j = 0;
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && before[i] === after[j]) {
      i += 1;
      j += 1;
      continue;
    }
    const range = { start: i, end: i, lines: [] };
    while ((i < before.length || j < after.length) && !(i < before.length && j < after.length && before[i] === after[j])) {
      if (j >= after.length || (i < before.length && lengths[i + 1][j] >= lengths[i][j + 1])) i += 1;
      else {
        range.lines.push(after[j]);
        j += 1;
      }
    }
    range.end = i;
    ranges.push(range);
  }
  return ranges;
}

function onlyMatch(lines, needle) {
  let found = -1;
  for (let at = 0; at + needle.length <= lines.length; at += 1) {
    if (!needle.every((line, offset) => lines[at + offset] === line)) continue;
    if (found >= 0) return -1;
    found = at;
  }
  return found;
}

export function mergeTextChange(original, proposed, current) {
  if (current === original) return proposed;
  const before = String(original).split("\n");
  const lines = String(current).split("\n");
  for (const range of changedRanges(before, String(proposed).split("\n"))) {
    const old = before.slice(range.start, range.end);
    let at = -1;
    for (let context = CONTEXT_LINES; context >= 0 && at < 0; context -= 1) {
      const lead = before.slice(Math.max(0, range.start - context), range.start);
      const needle = [...lead, ...old, ...before.slice(range.end, range.end + context)];
      if (!needle.some((line) => line.trim())) break;
      const match = onlyMatch(lines, needle);
      if (match >= 0) at = match + lead.length;
    }
    if (at < 0) return null;
    lines.splice(at, old.length, ...range.lines);
  }
  return lines.join("\n");
}
