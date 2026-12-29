/**
 * Fixes to what Pi sends and receives around tools. Cloud machines load this
 * file on its own beside `cloud/pi-extension.mjs`, so it imports nothing.
 */

/**
 * Repairs common model argument slips before Pi validates them: arrays or
 * objects sent as JSON strings, and objects such as {label, description} where
 * the schema asks for a list of strings. Anything else passes through unchanged.
 */
export function coerceToolArguments(schema, args) {
  if (!args || typeof args !== "object" || Array.isArray(args)) return args;
  const properties = schema?.properties || {};
  let changed = false;
  const next = { ...args };
  for (const [key, property] of Object.entries(properties)) {
    let value = next[key];
    if (typeof value === "string" && ["array", "object"].includes(property?.type)) {
      try {
        const parsed = JSON.parse(value);
        if (property.type === "array" ? Array.isArray(parsed) : parsed && typeof parsed === "object" && !Array.isArray(parsed)) value = parsed;
      } catch { /* Not JSON; let validation report it. */ }
    }
    if (property?.type === "array" && property.items?.type === "string" && Array.isArray(value) && value.some((item) => item && typeof item === "object")) {
      const labelOf = (item) => (item && typeof item === "object" ? item.label ?? item.name ?? item.title ?? item.value : item);
      // Drop description-only fragments when enough real choices remain.
      const labeled = value.filter((item) => typeof labelOf(item) === "string");
      value = (labeled.length >= 2 ? labeled : value).map((item) => labelOf(item) ?? item.description ?? item);
    }
    if (value !== args[key]) {
      next[key] = value;
      changed = true;
    }
  }
  return changed ? next : args;
}

/** Tool images a model still sees. Older ones are dropped in batches, because each drop rewrites the prompt prefix and costs its cache. */
const KEPT_TOOL_IMAGES = 6;
const TOOL_IMAGE_DROP_BATCH = 6;
const DROPPED_TOOL_IMAGE = { type: "text", text: "[Earlier screenshot removed from context. Take a new one if you need to see the page.]" };

/**
 * A long browser task sends every screenshot on every model call until compaction.
 * Only recent ones help, so older tool images become a short note. User images stay.
 *
 * @returns {object[]|null} the context to send, or null to leave it unchanged
 */
export function withoutOldToolImages(messages, { keep = KEPT_TOOL_IMAGES, batch = TOOL_IMAGE_DROP_BATCH } = {}) {
  const isToolImage = (message, block) => message?.role === "toolResult" && block?.type === "image";
  const total = messages.reduce((count, message) => count + (Array.isArray(message?.content) ? message.content.filter((block) => isToolImage(message, block)).length : 0), 0);
  let dropping = total - keep - ((total - keep) % batch);
  if (dropping <= 0) return null;
  return messages.map((message) => {
    if (!dropping || message?.role !== "toolResult" || !Array.isArray(message.content)) return message;
    const content = message.content.map((block) => {
      if (!dropping || !isToolImage(message, block)) return block;
      dropping -= 1;
      return DROPPED_TOOL_IMAGE;
    });
    return { ...message, content };
  });
}

/** Adds a tool the provider runs itself to a request body once, leaving any the caller set alone. */
export function withServerTool(payload, serverTool) {
  const tools = Array.isArray(payload?.tools) ? payload.tools : [];
  if (!tools.length || tools.some((tool) => tool?.type === serverTool.type)) return payload;
  return { ...payload, tools: [...tools, { type: serverTool.type, parameters: { ...serverTool.parameters } }] };
}
