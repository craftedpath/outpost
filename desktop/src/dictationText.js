/** Turns TinyASR's words into the text a person meant to write: no filler sounds, and their own names spelled right. */

const FILLERS = new Set(["uh", "uhm", "umm", "uhh", "ehm", "ahm", "hmm", "hm", "mmm", "хм", "ммм"]);
/** Only filler in English. "um" is a real word in German and Portuguese. */
const ENGLISH_FILLERS = new Set(["um", "ah", "er", "erm"]);
const LONGEST_NAME = 3;
/** How far a word may be from a custom word, as a share of its length, and still be taken for it. */
const NAME_DISTANCE = 0.18;

const bare = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const ending = (text) => text.match(/[^\p{L}\p{N}]+$/u)?.[0] || "";

function distance(left, right) {
  let row = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= right.length; j += 1) {
      next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (left[i - 1] === right[j - 1] ? 0 : 1)));
    }
    row = next;
  }
  return row[right.length];
}

function removeFillers(words, language) {
  const kept = [];
  let capital = false;
  for (const word of words) {
    const sound = bare(word.text);
    if (FILLERS.has(sound) || (language === "en" && ENGLISH_FILLERS.has(sound))) {
      if (/^\p{Lu}/u.test(word.text)) capital = true;
      // "a test uh." still ends the sentence.
      const end = ending(word.text);
      const last = kept.at(-1);
      if (last && /[.?!]/.test(end) && !/[.?!]$/.test(last.text)) last.text = last.text.replace(/,$/, "") + end;
      continue;
    }
    kept.push({ ...word, text: capital ? word.text.replace(/^\p{Ll}/u, (letter) => letter.toUpperCase()) : word.text });
    capital = false;
  }
  return kept;
}

function matchName(heard, name) {
  if (heard === name) return "";
  if (heard === `${name}s`) return "s";
  if (name.length < 6 || Math.abs(heard.length - name.length) > 2) return null;
  return distance(heard, name) / Math.max(heard.length, name.length) <= NAME_DISTANCE ? "" : null;
}

function spellNames(words, names) {
  if (!names.length) return words;
  const targets = names.map((name) => ({ name, key: bare(name) })).filter((target) => target.key);
  const result = [];
  for (let index = 0; index < words.length;) {
    let used = 0;
    // Try longer spans first because the recognizer may split a single name into multiple words.
    for (let count = Math.min(LONGEST_NAME, words.length - index); count > 0 && !used; count -= 1) {
      const span = words.slice(index, index + count);
      if (span.slice(0, -1).some((word) => ending(word.text))) continue;
      const heard = span.map((word) => bare(word.text)).join("");
      for (const { name, key } of targets) {
        const suffix = matchName(heard, key);
        if (suffix === null) continue;
        result.push({ ...span[0], text: name + suffix + ending(span.at(-1).text) });
        used = count;
        break;
      }
    }
    if (!used) { result.push(words[index]); used = 1; }
    index += used;
  }
  return result;
}

export function dictationText(words, { language = "en", names = [], final = false } = {}) {
  let list = (words || []).filter((word) => word?.text?.trim()).map((word) => ({ ...word, text: word.text.trim() }));
  // TinyASR marks a pause mid-thought with dots. Letting go of the key is the end of the thought.
  list = list.map((word, index) => ({ ...word, text: word.text.replace(/(\.{3}|…)$/, final && index === list.length - 1 ? "." : "") })).filter((word) => word.text);
  list = spellNames(removeFillers(list, language), names);
  return list.reduce((text, word) => (text && !word.join ? `${text} ${word.text}` : text + word.text), "");
}

/** Puts dictated text at the cursor, with a space where it would otherwise run into a word. */
export function insertDictation(draft, start, end, text) {
  const before = draft.slice(0, start);
  const after = draft.slice(end);
  const lead = before && !/\s$/.test(before) ? " " : "";
  const trail = after && !/^[\s.,;:!?)]/.test(after) ? " " : "";
  const inserted = `${lead}${text}${trail}`;
  return { value: before + inserted + after, caret: before.length + inserted.length - trail.length };
}

/** Custom words as typed in Settings: one per comma or line, without repeats. */
export function parseNames(value) {
  const seen = new Set();
  return String(value || "").split(/[,\n]/).map((name) => name.trim().slice(0, 60)).filter((name) => {
    const key = name.toLowerCase();
    if (!name || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 60);
}
