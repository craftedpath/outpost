import "./quiet-electron.mjs";

/**
 * Tests that launch a real Electron window pop up on the desktop, so they
 * stay out of plain `node --test tests/` runs. Opt in with
 * ORBIT_ELECTRON_TESTS=1 (the npm scripts that target them already do).
 */
export const skipElectron = process.env.ORBIT_ELECTRON_TESTS === "1"
  ? false
  : "launches Electron windows; set ORBIT_ELECTRON_TESTS=1 to run";
