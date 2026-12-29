export const MESSAGE_TOKEN_START = "\uFFF0";
export const MESSAGE_TOKEN_END = "\uFFF1";
export const MESSAGE_TOKEN_RE = /\uFFF0(\d+)\uFFF1/g;

export function embedInlineTokens(text, replacements = []) {
  const tokens = [];
  let next = String(text || "");
  [...replacements]
    .filter((item) => Number.isInteger(item.start) && Number.isInteger(item.end) && item.end >= item.start && item.node)
    .sort((left, right) => right.start - left.start || right.end - left.end)
    .forEach((item) => {
      const index = tokens.length;
      tokens.push(item.node);
      next = `${next.slice(0, item.start)}${MESSAGE_TOKEN_START}${index}${MESSAGE_TOKEN_END}${next.slice(item.end)}`;
    });
  return { text: next, tokens };
}

export function splitTokenText(value, tokens) {
  const parts = [];
  let lastIndex = 0;
  MESSAGE_TOKEN_RE.lastIndex = 0;
  let match = MESSAGE_TOKEN_RE.exec(value);
  while (match) {
    if (match.index > lastIndex) parts.push(value.slice(lastIndex, match.index));
    const token = tokens[Number(match[1])];
    parts.push(token ?? match[0]);
    lastIndex = match.index + match[0].length;
    match = MESSAGE_TOKEN_RE.exec(value);
  }
  if (lastIndex < value.length) parts.push(value.slice(lastIndex));
  return parts;
}
