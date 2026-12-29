import { createBrowserScriptApi } from "./browser-script-api.mjs";

/**
 * The persistent agent script, evaluated inside a sandboxed page that exposes
 * window.outpostBrowserScript.invoke. Electron and the web dev server share it.
 * With handlerErrorPrefix, a rejection that lacks the prefix every handler error
 * carries never came from Outpost's handler, so it is reported as bridgeError.
 */
/** Screenshots one script call returns. Each image() is kept, up to this many of the latest. */
export const MAX_SCRIPT_IMAGES = 4;

export function browserScriptSource(runId, code, { handlerErrorPrefix = "" } = {}) {
  return `(async () => {
            const outputs = []; const images = []; const observedPages = new Map(); let lastResult, scriptError, bridgeError; let completedActions = 0;
            globalThis.__outpostInvoke = async (operation, input) => {
              let result;
              try {
                if (typeof window.outpostBrowserScript?.invoke !== 'function') throw new Error('The browser script bridge is missing.');
                result = await window.outpostBrowserScript.invoke(${JSON.stringify(runId)}, operation, input);
              } catch (error) {
                const message = String(error?.message || error);
                if (!${JSON.stringify(handlerErrorPrefix)} || message.startsWith(${JSON.stringify(handlerErrorPrefix)})) throw error;
                bridgeError ||= message;
                throw new Error('Browser runtime bridge failed: ' + message);
              }
              lastResult = structuredClone(result);
              if(result.snapshot && result.url && result.snapshotKind !== 'diff') {
                observedPages.set(result.url, {...lastResult,imageDataUrl:undefined});
                if(observedPages.size > 8) observedPages.delete(observedPages.keys().next().value);
              }
              if(operation === 'act' || operation === 'batch') completedActions += result.completed || 0;
              return result;
            };
            const invoke = (operation, input) => globalThis.__outpostInvoke(operation, input);
            const browser = globalThis.__outpostBrowserApi ||= (${createBrowserScriptApi.toString()})(invoke, { text: value => globalThis.__outpostOutput.text(value), image: value => globalThis.__outpostOutput.image(value) });
            // Helpers a script saves on globalThis outlive its call, so text() and image() always
            // write to the call running now, the same way the browser API's own output does.
            globalThis.__outpostOutput = {
              text: value => { outputs.push(typeof value === 'string' ? value : JSON.stringify(value)); },
              image: value => { if(typeof value === 'string' && /^data:image\\/(png|jpeg);base64,/.test(value)) { images.push(value); if(images.length > ${MAX_SCRIPT_IMAGES}) images.shift(); } },
            };
            const text = value => globalThis.__outpostOutput.text(value);
            const image = value => globalThis.__outpostOutput.image(value);
            try { await (async () => { ${code}\n })(); } catch(error) { scriptError = error.message; }
            const lastObservation = lastResult ? {...lastResult, imageDataUrl:undefined} : undefined;
            const fallback = scriptError
              ? JSON.stringify({error:scriptError,completedActions,message:'Script stopped. Completed actions were not rolled back. Continue from the last observation; do not replay the script.',lastObservation})
              : JSON.stringify(lastObservation ?? {});
            return {bridgeError,error:scriptError,observation:lastObservation,observations:[...observedPages.values()],text:(scriptError || !outputs.length ? fallback : outputs.join('\\n')).slice(0,24000),imageDataUrl:images.at(-1) || lastResult?.imageDataUrl,imageDataUrls:images};
          })()`;
}
