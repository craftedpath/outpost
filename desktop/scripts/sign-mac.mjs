import { signAsync } from "@electron/osx-sign";

/**
 * Every signed file needs a timestamp from Apple, and codesign gives up on one
 * after about 15 seconds. Retrying the same file for about ten minutes rides
 * out a short outage.
 */
export const TIMESTAMP_ATTEMPTS = 20;
const TIMESTAMP_RETRY_DELAY_MS = 15_000;
const OTHER_ATTEMPTS = 4;
const OTHER_RETRY_DELAY_MS = 5_000;

export function isTimestampFailure(error) {
  return /timestamp was expected but was not found|timestamp service is not available/i.test(`${error?.message || error || ""}\n${error?.stderr || ""}`);
}

function wait(ms) {
  return new Promise((resolveWait) => setTimeout(resolveWait, ms));
}

/**
 * Signs the app, continuing from the file that failed when Apple's timestamp
 * server does not answer. electron-builder's own retry starts again from the
 * first of several hundred files, so a flaky server fails it every time. Any
 * other error signs everything again, as electron-builder does.
 */
export async function signWithRetries(options, { sign = signAsync, delay = wait, log = console.log } = {}) {
  const signed = new Set();
  let current = null;
  let failedFile = null;
  let timestampFailures = 0;
  let otherFailures = 0;
  const resumable = {
    ...options,
    ignore: (file) => signed.has(file) || Boolean(options.ignore?.(file)),
    // osx-sign asks for a file's options just before signing it, so reaching the next file means the last one succeeded.
    optionsForFile: (file) => {
      if (current && current !== file) signed.add(current);
      current = file;
      return options.optionsForFile?.(file) ?? null;
    },
  };
  for (;;) {
    current = null;
    try {
      await sign(resumable);
      return;
    } catch (error) {
      if (isTimestampFailure(error)) {
        timestampFailures = current === failedFile ? timestampFailures + 1 : 1;
        failedFile = current;
        if (timestampFailures >= TIMESTAMP_ATTEMPTS) {
          throw new Error(`Apple's timestamp server (timestamp.apple.com) did not answer ${TIMESTAMP_ATTEMPTS} times in a row, so the app could not be signed. Nothing is wrong with the build. Try again later or on another network.\n${error.message}`, { cause: error });
        }
        log(`  Apple's timestamp server did not answer (attempt ${timestampFailures}/${TIMESTAMP_ATTEMPTS}). ${signed.size} files are signed. Retrying…`);
        await delay(TIMESTAMP_RETRY_DELAY_MS);
        continue;
      }
      otherFailures += 1;
      if (otherFailures >= OTHER_ATTEMPTS) throw error;
      log(`  Signing failed (attempt ${otherFailures}/${OTHER_ATTEMPTS}): ${error?.message || error}. Starting over…`);
      signed.clear();
      await delay(OTHER_RETRY_DELAY_MS);
    }
  }
}

/** electron-builder `mac.sign` hook. */
export default async function sign(options) {
  await signWithRetries(options);
}
