import { canvasBlocks, indentCanvasSource, replaceCanvasBlocks } from "../../src/markdownInlineCanvas.js";

/** Replies rarely hold more than a few blocks; past this, the rest are left as written. */
const MAX_CHECKED_BLOCKS = 6;
const REPAIR_TIMEOUT_MS = 45_000;

export const INLINE_CANVAS_REPAIR_INSTRUCTIONS = [
  "You fix one inline Outpost canvas block from a chat reply. The block is bare JSX that uses components from orbit/canvas, which are all in scope.",
  "Return only the corrected JSX inside one fenced code block whose language is canvas. Keep the same components, numbers, labels, and intent; change only what the errors require.",
  "Use only the props in the declarations you are given. Do not add import or export lines, data fetching, or useDataset, and do not write any prose.",
].join(" ");

/** The repair request: the broken block, what failed, and the real declarations for the components it uses. */
export function inlineCanvasRepairPrompt({ source, errors = [], declarations = "" }) {
  return [
    "This canvas block failed Outpost's check:",
    "```canvas",
    String(source || "").trim(),
    "```",
    "",
    "Errors (line numbers count from the first line of the block):",
    ...errors.map((error) => `- ${String(error).trim()}`),
    "",
    "Declarations for the components it uses:",
    "```ts",
    String(declarations || "").trim(),
    "```",
  ].join("\n");
}

/** The JSX from a repair answer: the first fenced block, or the whole answer when it has no fence. */
export function repairedCanvasSource(answer) {
  const text = String(answer || "").trim();
  const fenced = text.match(/(`{3,}|~{3,})[^\n]*\n([\s\S]*?)\n[ \t]*\1/);
  return (fenced ? fenced[2] : text).trim();
}

/**
 * Checks every closed ```canvas block in a finished reply. A block that fails
 * goes to the model once with its errors and the SDK declarations; the fix is
 * kept only if it passes the same check. Returns the reply with fixes swapped
 * in, the `{ from, to }` replacements for the visible message, and the blocks
 * that still fail. Nothing here throws: a failed check or repair leaves the
 * block as written, and the chat shows its error.
 */
export async function repairInlineCanvases({ text, check, complete, declarationsFor = () => "", signal, onPhase } = {}) {
  const blocks = canvasBlocks(text).slice(0, MAX_CHECKED_BLOCKS);
  const result = { text: String(text || ""), replacements: [], failures: [] };
  if (!blocks.length || typeof check !== "function") return result;
  onPhase?.("Checking canvas");
  const seen = new Set();
  for (const block of blocks) {
    if (signal?.aborted) break;
    if (seen.has(block.raw)) continue;
    seen.add(block.raw);
    const first = await check(block.source).catch(() => ({ ok: true, errors: [] }));
    if (first.ok) continue;
    let fixed = "";
    if (typeof complete === "function") {
      onPhase?.("Fixing canvas");
      const timeout = AbortSignal.timeout(REPAIR_TIMEOUT_MS);
      try {
        const answer = await complete({
          instructions: INLINE_CANVAS_REPAIR_INSTRUCTIONS,
          prompt: inlineCanvasRepairPrompt({ source: block.source, errors: first.errors, declarations: declarationsFor(block.source) }),
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
        fixed = repairedCanvasSource(answer);
      } catch {
        fixed = "";
      }
    }
    const second = fixed && fixed !== block.source.trim() ? await check(fixed).catch(() => ({ ok: false, errors: [] })) : null;
    if (second?.ok) result.replacements.push({ from: block.raw, to: indentCanvasSource(fixed, block.indent) });
    else result.failures.push({ source: block.source, errors: first.errors });
  }
  result.text = replaceCanvasBlocks(result.text, result.replacements);
  return result;
}
