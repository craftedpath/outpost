/** Cloud threads from the renderer. They exist only in the Mac app, so the web build reports them as not set up. */
import { saveSecret } from "./secretsClient.js";

const desktop = () => globalThis.window?.outpost;
const NOT_SET_UP = { ok: true, hasKey: false, signedInAt: null, codexAt: null, piAt: null, piLimitUsd: 5, signingIn: false, limitUsd: 25, monthUsd: 0, problem: "", machines: [] };

async function call(method, request) {
  const task = desktop()?.[method];
  if (!task) return NOT_SET_UP;
  const result = await task(request);
  if (!result?.ok) throw new Error(result?.error || "The cloud did not respond.");
  return result;
}

/** @param {{refresh?: boolean}} [request] `refresh` asks E2B for each machine's state instead of using the last known one. */
export const cloudStatus = (request = {}) => call("cloudStatus", request);
export const setCloudLimit = (usd) => call("cloudSetLimit", { usd });
/** Lets Codex run on the user's cloud machines with a temporary token from this Mac's ChatGPT sign-in. */
export const setCloudCodex = (on) => call("cloudSetCodex", { on });
/** Lets cloud threads use the user's API keys from Settings > Models, up to a limit for each message. */
export const setCloudPi = (on) => call("cloudSetPi", { on });
export const setCloudPiLimit = (usd) => call("cloudSetPiLimit", { usd });
export const signInToCloud = (request) => call("cloudSignIn", request);
export const signOutOfCloud = () => call("cloudSignOut");
export const deleteCloudMachine = (root) => call("cloudDeleteMachine", { root });
/** Files Git ignores that the thread made on its machine. A merge leaves them behind and deletes the machine. */
export const cloudIgnoredFiles = async (root) => (await call("cloudIgnoredFiles", { root })).files || [];
export const onCloudChanged = (callback) => desktop()?.onCloudChanged?.(callback) || (() => {});
export const onCloudSignInPhase = (callback) => desktop()?.onCloudSignInPhase?.(callback) || (() => {});

export function saveCloudKey(value) {
  return saveSecret({ name: "e2b", value, env: "E2B_API_KEY", hosts: ["api.e2b.app", "*.e2b.app"], description: "Cloud threads" });
}

/** Whether new threads can start in the cloud. */
export function cloudReady(status) {
  return Boolean(status?.hasKey && (status.signedInAt || status.codexAt || status.piAt));
}
