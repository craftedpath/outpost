import { fencedBlockIsClosed } from "./markdownInlineCanvas.js";

export const REPLY_BUTTONS_TAG = "reply-buttons";
export const REPLY_LANGUAGE = "reply";
export const REPLY_MAX_OPTIONS = 4;
export const REPLY_MAX_LENGTH = 500;

/**
 * The replies in a ```reply block: one per non-empty line, trimmed, without
 * list bullets or wrapping quotes, duplicates dropped, at most
 * `REPLY_MAX_OPTIONS`. Lines longer than `REPLY_MAX_LENGTH` are not replies.
 */
export function replyOptions(source) {
  const seen = new Set();
  const options = [];
  for (const line of String(source || "").split("\n")) {
    const text = line.trim().replace(/^(?:[-*+]|\d+[.)])\s+/, "").replace(/^(["'`])(.*)\1$/, "$2").trim();
    if (!text || text.length > REPLY_MAX_LENGTH || seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase());
    options.push(text);
    if (options.length >= REPLY_MAX_OPTIONS) break;
  }
  return options;
}

/** The live reply group, the one the number keys act on. Older turns have none. */
export const LIVE_REPLY_KEYS_SELECTOR = ".message__reply-keys.is-live";

/**
 * The reply a key press picks, counted from 1: a bare digit while the composer
 * holds nothing, so a digit typed into a message is never taken. 0 for any
 * other key.
 */
export function replyKeyNumber(event, draft) {
  if (String(draft || "") || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.isComposing) return 0;
  return /^[1-9]$/.test(String(event.key)) ? Number(event.key) : 0;
}

/**
 * The button for reply `number` in the last live reply group under `root`.
 * The keys click the button on screen, so a key can only send what its number
 * is drawn beside.
 */
export function liveReplyButton(root, number) {
  const group = [...(root?.querySelectorAll?.(LIVE_REPLY_KEYS_SELECTOR) || [])].at(-1);
  return group?.querySelector(`[data-reply-key="${number}"]`) || null;
}

function replaceBlocks(parent, markdown) {
  if (!Array.isArray(parent?.children)) return;
  parent.children = parent.children.map((child) => {
    if (child.type === "code" && String(child.lang || "").toLowerCase() === REPLY_LANGUAGE) {
      return {
        type: "replyButtons",
        position: child.position,
        data: {
          hName: REPLY_BUTTONS_TAG,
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
 * Remark plugin: a fenced block with the language `reply` becomes one
 * `reply-buttons` element, so a reply that asks the user to answer with an
 * exact phrase ("signed in", "done") shows that phrase as a numbered button
 * that sends it instead of a code block to copy.
 */
export function remarkReplyButtons() {
  return (tree, file) => {
    replaceBlocks(tree, String(file?.value ?? ""));
  };
}

/** The source, replies, and completeness stored on a `reply-buttons` element. */
export function replyButtonsProps(node) {
  const properties = node?.properties || {};
  const source = String(properties.dataSource ?? "");
  return { source, options: replyOptions(source), complete: String(properties.dataComplete) === "true" };
}
