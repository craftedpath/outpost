import type { Token, Tokens } from "marked";

export type MarkdownImage = { src: string; alt: string };

/** One or more images in a row, shown as a single image or a gallery. */
export type ImageRun = { type: "images"; raw: string; images: MarkdownImage[] };

export type MarkdownBlock = Token | ImageRun;

type Segment = { text: Token[] } | { image: MarkdownImage };

const SPLITTABLE_BLOCKS = new Set(["paragraph", "text", "heading"]);

function childTokens(token: Token): Token[] | null {
  const children = (token as { tokens?: Token[] }).tokens;
  return Array.isArray(children) ? children : null;
}

function holdsImage(token: Token): boolean {
  return token.type === "image" || Boolean(childTokens(token)?.some(holdsImage));
}

function isBlank(token: Token) {
  return token.type === "br" || (token.type === "text" && !childTokens(token) && !String((token as Tokens.Text).text).trim());
}

/**
 * Pulls images out of inline tokens, in order. A wrapper such as bold or a link
 * splits around its image, so "**a ![b](c) d**" keeps "a" and "d" bold.
 */
function splitInline(tokens: Token[]): Segment[] {
  const segments: Segment[] = [];
  let text: Token[] = [];
  const flush = () => {
    if (text.length) segments.push({ text });
    text = [];
  };
  for (const token of tokens) {
    if (token.type === "image") {
      flush();
      const image = token as Tokens.Image;
      segments.push({ image: { src: image.href, alt: image.text || "" } });
    } else if (holdsImage(token)) {
      flush();
      for (const inner of splitInline(childTokens(token)!)) {
        segments.push("image" in inner ? inner : { text: [{ ...token, tokens: inner.text } as Token] });
      }
    } else {
      text.push(token);
    }
  }
  flush();
  return segments;
}

/** Drops the line break or spaces an image leaves at the edges of the text around it. */
function trimEdges(tokens: Token[]): Token[] {
  const trimmed = [...tokens];
  while (trimmed.length && isBlank(trimmed[0])) trimmed.shift();
  while (trimmed.length && isBlank(trimmed[trimmed.length - 1])) trimmed.pop();
  const edge = (index: number, trim: (text: string) => string) => {
    const token = trimmed[index];
    if (token?.type === "text" && !childTokens(token)) trimmed[index] = { ...token, text: trim((token as Tokens.Text).text) } as Token;
  };
  edge(0, (text) => text.trimStart());
  edge(trimmed.length - 1, (text) => text.trimEnd());
  return trimmed;
}

/**
 * Lays out a reply's blocks so every image draws however the reply was
 * formatted: images leave the paragraph, list item, or heading that held them,
 * in order, and images with nothing between them become one run, as
 * remarkImageGallery does on the desktop.
 */
export function withImageRuns(tokens: Token[]): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  let run: MarkdownImage[] = [];
  const flush = () => {
    if (run.length) blocks.push({ type: "images", raw: "", images: run });
    run = [];
  };
  for (const token of tokens) {
    const inline = SPLITTABLE_BLOCKS.has(token.type) ? childTokens(token) : null;
    if (inline?.some(holdsImage)) {
      for (const segment of splitInline(inline)) {
        if ("image" in segment) {
          run.push(segment.image);
          continue;
        }
        const text = trimEdges(segment.text);
        if (!text.length) continue;
        flush();
        blocks.push({ ...token, tokens: text } as Token);
      }
      continue;
    }
    if (token.type === "space" && run.length) continue;
    flush();
    blocks.push(token);
  }
  flush();
  return blocks;
}
