import type { Tokens } from "marked";
import { replyOptions } from "../../../desktop/src/markdownReplyButtons.js";
import type { Thread } from "./types";

/** Marked emits a code token even while its closing fence is still streaming. */
export function chatBlock({ lang, raw, text }: Tokens.Code) {
  const kind = lang?.trim().split(/\s+/)[0].toLowerCase();
  if (kind !== "reply" && kind !== "canvas") return null;
  const marker = raw.match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
  const last = raw.trimEnd().split("\n").at(-1)?.trim();
  const closed = marker && last?.startsWith(marker) && /^`+$|^~+$/.test(last);
  if (kind === "canvas") return { kind: "canvas" as const, complete: !!closed };
  const options: string[] = replyOptions(text);
  return options.length ? { kind: "reply" as const, complete: !!closed, options } : null;
}

/** Same turn boundary as desktop. A trailing notice doesn't retire the buttons. */
export function replyTurn(thread: Thread | null) {
  const messages = thread?.messages ?? [];
  const start = messages.findLastIndex(m => m.kind === "user" || (m.kind === "assistant" && m.work));
  const waiting = !thread || thread.running || thread.status !== "idle" || thread.queue?.locked ||
    messages.some(m => m.kind === "prompt" && m.state === "pending");
  return { start, waiting };
}
