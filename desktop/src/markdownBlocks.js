const FENCE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
/** A line that cannot continue a list, quote, table or paragraph once a blank line comes before it. */
const BLOCK_START = /^(?:#{1,6} |[A-Za-z]|\*\*[^\s*]|`)/;
/** Reference links and footnotes reach across the whole text, and raw HTML can span blank lines. */
const WHOLE_TEXT = /^ {0,3}(?:<|\[[^\]]+\]:)|\[\^/m;

/**
 * Splits markdown where parsing each part alone gives the same result as
 * parsing it whole. While a reply streams only its last part changes, so the
 * finished parts are not parsed again on every update. Text that cannot be
 * split safely comes back as one part.
 *
 * @returns {string[]}
 */
export function splitMarkdownBlocks(markdown) {
  const text = String(markdown || "");
  if (WHOLE_TEXT.test(text)) return [text];
  const blocks = [];
  let lines = [];
  let fence = null;
  let blank = false;
  for (const line of text.split("\n")) {
    const match = line.match(FENCE);
    if (!fence && blank && BLOCK_START.test(line)) {
      blocks.push(lines.join("\n"));
      lines = [];
    }
    if (match) {
      const [, indent, marker, rest] = match;
      if (fence) {
        if (marker[0] === fence[0] && marker.length >= fence.length && !rest.trim()) fence = null;
      } else if (marker[0] !== "`" || !rest.includes("`")) {
        // An indented fence may belong to a list item, whose end also ends the fence.
        if (indent) return [text];
        fence = marker;
      }
    }
    blank = !line.trim();
    lines.push(line);
  }
  blocks.push(lines.join("\n"));
  return blocks;
}
