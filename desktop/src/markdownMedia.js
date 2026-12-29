import { chatMediaType } from "../electron/code/chat-file.mjs";
import { markdownFilePath } from "./codebaseFilePath.js";

// Keep punctuation and surrounding prose together. A standalone media link
// renders in place. In a sentence, leave the label and put the controls below.
export function rehypeMedia() {
  function visit(node) {
    if (!node.children) return;
    node.children.forEach(visit);
    if (!["p", "li", "td", "blockquote"].includes(node.tagName) || node.children.length < 2) return;
    const links = node.children.filter(child =>
      child.tagName === "a" && chatMediaType(markdownFilePath(child.properties.href))
    );
    if (!links.length) return;
    // Consecutive clips already have their own captions. Avoid repeating
    // the labels in a separate line above the players.
    if (node.children.every(child => links.includes(child) || child.tagName === "br"
      || (child.type === "text" && !child.value.trim()))) return;
    for (const link of links) {
      node.children.push({
        ...link,
        properties: { ...link.properties, "data-media": links.length === 1 ? "controls" : "captioned" },
      });
      link.properties["data-media"] = "label";
    }
  }
  return visit;
}
