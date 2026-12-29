import { join } from "node:path";

export function outpostAgentDir(userDataPath) {
  return join(String(userDataPath || "").trim(), "pi");
}

export function outpostSessionDir(userDataPath) {
  return join(outpostAgentDir(userDataPath), "sessions");
}

/**
 * Generated images live in Outpost's app data, never the chat's folder, so they
 * do not pile up in a repo. The chat storage sweep deletes the ones no saved
 * chat shows. An image the user wants in the project is saved there by name.
 */
export function imageOutputDir({ userDataPath } = {}) {
  return join(String(userDataPath || "").trim() || process.cwd(), "generated-images");
}

/** Generated sounds, kept and swept the same way as generated images. */
export function soundOutputDir({ userDataPath } = {}) {
  return join(String(userDataPath || "").trim() || process.cwd(), "generated-sounds");
}
