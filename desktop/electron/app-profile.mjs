import { cpSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { STORE_NAME, SUPPORT_FILE_NAMES } from "../src/appIdentity.js";

export const PACKAGED_PROFILE_NAME = "Orbit";
export const DEVELOPMENT_PROFILE_NAME = "Orbit Dev";

/**
 * Settings, sign-ins, and chats a new development profile copies from the
 * installed app. Browser storage, caches, and agent sandboxes stay behind:
 * sharing them between two running apps is what the separate profile avoids.
 */
export const SEEDED_PROFILE_ENTRIES = [
  `${STORE_NAME}.json`,
  "workspace.sqlite",
  ...SUPPORT_FILE_NAMES,
  join("pi", "auth.json"),
  join("pi", "models.json"),
  join("pi", "models-store.json"),
  "workspace-state",
  "workspaces",
  "canvases",
];

/**
 * The installed app and a development run each get their own profile. Two
 * Chromium processes on one profile overwrite each other's cookies and lock
 * each other out of site storage, which breaks sign-in in the browser pane.
 */
export function appProfileDirectory({ appData, packaged }) {
  return join(appData, packaged ? PACKAGED_PROFILE_NAME : DEVELOPMENT_PROFILE_NAME);
}

/**
 * Creates the development profile on first run from the installed app's
 * profile. An existing development profile is left as it is.
 * @returns {string[]} The entries that were copied.
 */
export function seedDevelopmentProfile({ appData, destination }) {
  const source = join(appData, PACKAGED_PROFILE_NAME);
  if (existsSync(destination) || source === destination) return [];
  mkdirSync(destination, { recursive: true });
  if (!existsSync(source)) return [];
  const copied = [];
  for (const entry of SEEDED_PROFILE_ENTRIES) {
    const from = join(source, entry);
    if (!existsSync(from)) continue;
    try {
      cpSync(from, join(destination, entry), { recursive: true, preserveTimestamps: true });
      copied.push(entry);
    } catch (error) {
      console.warn(`[outpost] Could not copy ${entry} into the development profile:`, error.message);
    }
  }
  return copied;
}
