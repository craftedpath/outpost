export const INLINE_CANVAS_TAG = "inline-canvas";
export const INLINE_CANVAS_LANGUAGE = "canvas";

const CLOSING_FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

/**
 * True when a fenced block in `markdown` has its closing fence. While a reply
 * streams, an open fence runs to the end of the text, so this is how a block
 * knows it is finished and safe to compile.
 */
export function fencedBlockIsClosed(markdown, position) {
  const start = position?.start?.offset;
  const end = position?.end?.offset;
  if (!Number.isInteger(start) || !Number.isInteger(end) || end <= start) return false;
  const lines = String(markdown || "").slice(start, end).split("\n");
  return lines.length >= 2 && CLOSING_FENCE.test(lines.at(-1));
}

function replaceBlocks(parent, markdown) {
  if (!Array.isArray(parent?.children)) return;
  parent.children = parent.children.map((child) => {
    if (child.type === "code" && String(child.lang || "").toLowerCase() === INLINE_CANVAS_LANGUAGE) {
      return {
        type: "inlineCanvas",
        position: child.position,
        data: {
          hName: INLINE_CANVAS_TAG,
          hProperties: { dataSource: String(child.value || ""), dataComplete: fencedBlockIsClosed(markdown, child.position) ? "true" : "false" },
          hChildren: [],
        },
      };
    }
    replaceBlocks(child, markdown);
    return child;
  });
}

/**
 * Remark plugin: a fenced block with the language `canvas` becomes one
 * `inline-canvas` element carrying its source and whether its fence is
 * closed, so the reply renders the canvas in place instead of the code.
 */
export function remarkInlineCanvas() {
  return (tree, file) => {
    replaceBlocks(tree, String(file?.value ?? ""));
  };
}

/** The source and completeness stored on an `inline-canvas` element. */
export function inlineCanvasProps(node) {
  const properties = node?.properties || {};
  return {
    source: String(properties.dataSource ?? ""),
    complete: String(properties.dataComplete) === "true",
  };
}

const FENCE_LINE = /^([ \t]*)(`{3,}|~{3,})(.*)$/;

/**
 * Every closed ```canvas block in a reply, found line by line so the main
 * process needs no markdown parser. `raw` is the exact text between the
 * fences, `source` the same text with the fence's indentation removed (as in a
 * list item), and `indent` that indentation. Blocks inside other fenced code
 * are skipped.
 */
export function canvasBlocks(text) {
  const lines = String(text || "").split("\n");
  const blocks = [];
  let open = null;
  for (let index = 0; index < lines.length; index += 1) {
    const match = lines[index].match(FENCE_LINE);
    if (!open) {
      if (!match || (match[2][0] === "`" && match[3].includes("`"))) continue;
      const language = match[3].trim().split(/\s+/)[0].toLowerCase();
      open = { indent: match[1], marker: match[2], language, start: index + 1 };
      continue;
    }
    const closes = match && match[2][0] === open.marker[0] && match[2].length >= open.marker.length && !match[3].trim();
    if (!closes) continue;
    if (open.language === INLINE_CANVAS_LANGUAGE) {
      const body = lines.slice(open.start, index);
      const raw = body.join("\n");
      const source = body.map((line) => (line.startsWith(open.indent) ? line.slice(open.indent.length) : line.replace(/^[ \t]+/, ""))).join("\n");
      blocks.push({ raw, source, indent: open.indent });
    }
    open = null;
  }
  return blocks;
}

/** Puts a fixed block's source back at the original block's indentation. */
export function indentCanvasSource(source, indent = "") {
  if (!indent) return String(source || "");
  return String(source || "").split("\n").map((line) => (line ? `${indent}${line}` : line)).join("\n");
}

/** Swaps block bodies ({ from, to } pairs of raw text) in a reply. */
export function replaceCanvasBlocks(text, replacements = []) {
  let next = String(text || "");
  for (const { from, to } of Array.isArray(replacements) ? replacements : []) {
    if (typeof from === "string" && from && typeof to === "string") next = next.split(from).join(to);
  }
  return next;
}
