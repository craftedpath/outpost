import { spawn } from "node:child_process";
import { join } from "node:path";
import { normalizeCompletionSound } from "../src/completionSound.js";

export function playCompletionSound(sound, {
  platform = process.platform,
  spawnProcess = spawn,
} = {}) {
  if (platform !== "darwin") return false;

  try {
    const player = spawnProcess("/usr/bin/afplay", [
      join("/System/Library/Sounds", `${normalizeCompletionSound(sound)}.aiff`),
    ], {
      detached: true,
      stdio: "ignore",
    });
    player.on("error", () => {});
    player.unref();
    return true;
  } catch {
    return false;
  }
}
