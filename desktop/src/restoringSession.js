import { firstName } from "./onboarding.js";

/**
 * The launch screen greets the person before their account has loaded, so the
 * last signed-in first name is kept on this Mac. Only the first name is stored,
 * and signing out clears it.
 */
export const RESTORE_NAME_KEY = "orbit-restore-first-name";

/** The greeting stays up at least this long so it finishes writing itself in. */
export const RESTORE_MIN_VISIBLE_MS = 1100;

/** How long the greeting takes to fade out over the app once the account is ready. */
export const RESTORE_DEPART_MS = 620;

/** Morning until noon, afternoon until 5pm, evening otherwise (late night included). */
export function greetingFor(date = new Date()) {
  const hour = date.getHours();
  if (hour >= 5 && hour < 12) return "Good morning";
  if (hour >= 12 && hour < 17) return "Good afternoon";
  return "Good evening";
}

export function restoreGreeting(name, date = new Date()) {
  const clean = String(name || "").trim();
  return clean ? `${greetingFor(date)}, ${clean}` : greetingFor(date);
}

export function readRestoreName(storage) {
  try {
    return String(storage?.getItem(RESTORE_NAME_KEY) || "").trim().slice(0, 40);
  } catch {
    return "";
  }
}

/** Keep the signed-in person's first name, or clear it when nobody is signed in. */
export function rememberRestoreName(storage, { signedIn, account } = {}) {
  try {
    const name = signedIn ? firstName(account?.name, account?.email) : "";
    if (name && name !== "there") storage?.setItem(RESTORE_NAME_KEY, name);
    else storage?.removeItem(RESTORE_NAME_KEY);
  } catch {
    // Storage can be unavailable in locked-down sessions; the greeting just drops the name.
  }
}

/**
 * Timing for the hand-off once the account has loaded. A fast restore holds the
 * greeting until it has written itself in; reduced motion skips straight to the app.
 */
export function restoreHandoffPlan(elapsedMs, { reducedMotion = false } = {}) {
  if (reducedMotion) return { holdMs: 0, departMs: 0 };
  return { holdMs: Math.max(0, Math.round(RESTORE_MIN_VISIBLE_MS - elapsedMs)), departMs: RESTORE_DEPART_MS };
}
