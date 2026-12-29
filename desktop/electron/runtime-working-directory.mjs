import { mkdirSync } from "node:fs";
import { isAbsolute, join } from "node:path";

function safeDirectoryName(value, fallback) {
  const name = String(value || "")
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "")
    .slice(0, 80);

  return name || fallback;
}

export function resolveRuntimeWorkingDirectory({
  userDataPath,
  requestedPath,
  ownerId,
  purpose = "teammate",
} = {}) {
  const appDataPath = String(userDataPath || "").trim();
  if (!isAbsolute(appDataPath)) {
    throw new TypeError("Outpost runtime workspaces require an absolute user data path.");
  }

  const explicitPath = String(requestedPath || "").trim();
  if (isAbsolute(explicitPath)) {
    return explicitPath;
  }

  const workspacesPath = join(appDataPath, "workspaces");
  const directoryName = purpose === "system"
    ? "_system"
    : safeDirectoryName(ownerId, "teammate");
  const workingDirectory = join(workspacesPath, directoryName);

  mkdirSync(workingDirectory, { recursive: true, mode: 0o700 });

  return workingDirectory;
}
