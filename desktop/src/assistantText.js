export function joinAssistantSegments(segments) {
  return [...(segments?.values?.() || [])]
    .map((text) => String(text || "").trim())
    .filter(Boolean)
    .join("\n\n");
}

export function mergeAssistantReply(previous = "", incoming = "") {
  const prior = String(previous || "");
  const next = String(incoming || "");
  if (!next) return prior;
  if (!prior) return next;
  if (next === prior) return prior;
  if (next.startsWith(prior)) return next;
  if (prior.startsWith(next)) return prior;
  return `${prior.trimEnd()}\n\n${next.trimStart()}`;
}

export function appendAssistantDelta(previous = "", incoming = "") {
  const prior = String(previous || "");
  const next = String(incoming || "");
  if (!next) return prior;
  if (!prior) return next;
  if (next === prior) return prior;
  if (next.startsWith(prior)) return next;
  if (prior.startsWith(next)) return prior;
  const needsSpace = /\S$/.test(prior) && /^\S/.test(next) && !/^[,.;:!?)]/.test(next);
  return `${prior}${needsSpace ? " " : ""}${next}`;
}

export function setAssistantSegment(segments, id, text) {
  const key = String(id || "message");
  const merged = mergeAssistantReply(segments.get(key) || "", text);
  if (merged) segments.set(key, merged);
  return joinAssistantSegments(segments);
}

export function createAssistantTextAccumulator() {
  const segments = new Map();
  let joined = "";

  function apply(id, text) {
    joined = setAssistantSegment(segments, id, text);
    return joined;
  }

  function merge(text) {
    joined = mergeAssistantReply(joined, text);
    return joined;
  }

  function appendDelta(text) {
    joined = appendAssistantDelta(joined, text);
    return joined;
  }

  return {
    apply,
    merge,
    appendDelta,
    text() {
      return joined;
    },
  };
}
