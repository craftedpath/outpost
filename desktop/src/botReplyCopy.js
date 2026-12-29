import { localImagePath } from "./codebaseFilePath.js";
import { workFinalText } from "./workTranscript.js";

const MARKDOWN_IMAGE = /!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;

/** Local image files a reply shows, in order and without repeats. Web images are left out. */
export function botReplyImagePaths(markdown) {
  const paths = [];
  for (const match of String(markdown || "").matchAll(MARKDOWN_IMAGE)) {
    const path = localImagePath(match[1]);
    if (path && !paths.includes(path)) paths.push(path);
  }
  return paths;
}

export function botReplyMarkdown(message) {
  const final = workFinalText(message);
  if (final || !message?.work || !["failed", "stopped"].includes(message.work.status)) return final;
  return message.work.items.filter((item) => item.type === "message").map((item) => item.text || "").join("\n\n");
}

export function showsBotReplyFooter(message) {
  return message?.author === "bot" || message?.author === "error";
}
