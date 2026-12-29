import { BROWSER_USE_LABEL, browserUseConnected } from "./browser-policy.mjs";

/**
 * Computer use is retired. Settings and setup offer Browser Use only.
 * This module stays renderer-safe — no Node imports.
 */

export const COMPUTER_DRIVERS = ["browser"];
export const DEFAULT_COMPUTER_DRIVER = "browser";

export const COMPUTER_DRIVER_LABELS = {
  browser: BROWSER_USE_LABEL,
};

export function normalizeComputerDriver(_value) {
  return DEFAULT_COMPUTER_DRIVER;
}

export function computerDriverLabel(_driver) {
  return BROWSER_USE_LABEL;
}

export { browserUseConnected };
