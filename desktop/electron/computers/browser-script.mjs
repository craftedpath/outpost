import { createScriptRunner } from "./browser-script-runner.mjs";
import { BrowserWindow, ipcMain } from "electron";

/** Persistent JavaScript runs in a sandboxed renderer, never in Electron's main process. */
export function createBrowserScriptRunner(service, options = {}) {
  return createScriptRunner(service, { BrowserWindow, ipcMain }, options);
}
