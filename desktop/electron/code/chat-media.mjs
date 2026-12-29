import { randomUUID } from "node:crypto";
import { isAbsolute } from "node:path";
import { chatMediaType } from "./chat-file.mjs";
import { IMAGE_LIBRARY_SCHEME, videoResponse } from "../workspace/workspace-images.mjs";

// A URL names one clicked file until its player closes. Never interpret a
// protocol request as a path, or expose the chat folder to other renderers.
export function createChatMedia() {
  const active = new Map();
  return {
    register(path) {
      const type = chatMediaType(path);
      if (!type || !isAbsolute(path)) return "";
      const url = `${IMAGE_LIBRARY_SCHEME}://preview/${randomUUID()}`;
      active.set(url, { path, type });
      return url;
    },
    release(url) { active.delete(url); },
    clear() { active.clear(); },
    response(request) {
      const entry = active.get(request.url);
      if (!entry) return null;
      return videoResponse(entry.path, request.headers.get("range") || "", entry.type);
    },
  };
}
