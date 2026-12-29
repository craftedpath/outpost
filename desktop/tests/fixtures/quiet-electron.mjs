import { fileURLToPath } from "node:url";
import { _electron } from "playwright";

/**
 * Makes Electron apps launched by these tests load the quiet-window helper, so
 * test windows stay invisible and never take focus. Playwright deletes
 * NODE_OPTIONS when it launches Electron, so the helper goes in as a -r preload.
 */
const helper = fileURLToPath(new URL("./quiet-electron-main.cjs", import.meta.url));
if (!_electron.launch.outpostQuietWindows) {
  const launch = _electron.launch.bind(_electron);
  _electron.launch = (options = {}) => launch({ ...options, args: ["-r", helper, ...(options.args || [])] });
  _electron.launch.outpostQuietWindows = true;
}
