import { grokEffortValue } from "../../src/modeModels.js";
import { GROK_PROVIDER } from "./provider-registry.mjs";

const id = GROK_PROVIDER.value;
const loadSdk = () => import("@cursor/sdk");

export function grokModels(catalog) {
  return catalog.filter(model => model.id).map(model => {
    const effort = model.parameters?.find(p => /^(reasoning[-_ ]?)?effort$|^reasoning$/i.test(p.id));
    return {
      value: model.id, label: model.displayName || model.id, description: model.description || "",
      supportsImageInput: true,
      ...(effort && { effortId: effort.id, efforts: effort.values.map(v => v.value) }),
    };
  });
}

export function grokModelSelection(option, requested) {
  const match = grokEffortValue(option.efforts, requested);
  return { id: option.value, ...(match && { params: [{ id: option.effortId, value: match }] }) };
}

// Only public model metadata belongs in status. The encrypted key never crosses into the renderer.
export function createGrokProvider({ readKey, saveKey, clearKey, openExternal, sdk = loadSdk, cachedModels = [], cache = () => {} }) {
  let models = Array.isArray(cachedModels) ? cachedModels : [];
  function updateModels(next) {
    const changed = JSON.stringify(models) !== JSON.stringify(next);
    models = next;
    if (changed) {
      // A failed metadata write should not invalidate a verified credential.
      try { cache(models); } catch { /* Refresh from the SDK on the next launch. */ }
    }
  }
  let pending, login, checked = 0;
  let active = 0;
  let error = "";
  const groups = () => models.length ? [{ id, label: GROK_PROVIDER.label, models }] : [];

  async function discover(apiKey) {
    const { Cursor } = await sdk();
    let timer;
    try {
      const catalog = await Promise.race([
        Cursor.models.list({ apiKey }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Model discovery timed out.")), 15000); }),
      ]);
      const next = grokModels(catalog);
      if (!next.length) throw new Error("No available models.");
      return next;
    } finally {
      clearTimeout(timer);
    }
  }

  async function refresh({ force = false } = {}) {
    if (login || (!force && Date.now() - checked < 30 * 60_000)) return;
    if (pending) return pending;
    pending = Promise.resolve().then(async () => {
      try {
        const key = await readKey();
        updateModels(key ? await discover(key) : []);
        error = "";
      } catch (cause) {
        if (cause.status === 401 || cause.code === "authentication_error") {
          updateModels([]);
        }
        error = "Could not refresh Grok Build. Check your connection or sign in again.";
      } finally {
        checked = Date.now();
        pending = null;
      }
    });
    return pending;
  }

  async function configure({ apiKey, action } = {}) {
    if (action === "cancel") return login?.abort();
    if (login || active) throw new Error("Finish the current Grok Build chat or sign-in first.");
    const controller = login = new AbortController();
    try {
      await pending;
      if (action === "logout") {
        await clearKey();
        updateModels([]);
      } else {
        let key = apiKey?.trim();
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(300000)]);
        if (!key) {
          const { Cursor } = await sdk();
          signal.throwIfAborted();
          const result = await Cursor.auth.login({
            apiKeyName: "Outpost", store: null, signal, openBrowser: openExternal, onLoginUrl() {},
          });
          key = result.apiKey;
        }
        signal.throwIfAborted();
        if (!key) throw new Error("Missing Grok Build key.");
        const next = await discover(key);
        signal.throwIfAborted();
        await saveKey(key);
        updateModels(next);
      }
      error = "";
      checked = Date.now();
      return models[0]?.value;
    } catch {
      throw new Error(action === "logout" ? "Could not disconnect Grok Build." :
        controller.signal.aborted ? "Grok Build sign-in canceled." :
        "Could not connect Grok Build. Check your account access or use a personal key with CLI and SDK access.");
    } finally {
      login = null;
    }
  }

  function status(base, selection) {
    const next = { ...base, grok: { error, signedIn: Boolean(models.length) },
      providerGroups: [...base.providerGroups.filter(group => group.id !== id), ...groups()],
      savedProviderIds: [...base.savedProviderIds.filter(value => value !== id), ...groups().map(group => group.id)],
    };
    if (selection.providerId !== id) return next;
    const selected = models.find(m => m.value === selection.model) || models[0];
    return { ...next, providerId: id, providerLabel: GROK_PROVIDER.label, source: id,
      configured: Boolean(selected), model: selected?.value, modelLabel: selected?.label, models, catalog: models };
  }

  async function run(options) {
    if (login) throw new Error("Wait for Grok Build sign-in to finish.");
    active++;
    try {
      const apiKey = await readKey();
      const option = models.find(m => m.value === options.request.model);
      if (!apiKey || !option) throw new Error("Choose a connected Grok Build model in Settings.");
      const { runGrokAgent } = await import("./grok-session.mjs");
      return await runGrokAgent({ ...options, apiKey, model: grokModelSelection(option, options.request.reasoningEffort) });
    } finally {
      active--;
    }
  }

  return { refresh, configure, status, groups, run, cancel: () => login?.abort(), usage: async () => grokUsage(await readKey()) };
}

// The SDK exposes per-agent tokens. T3 reads account limits from the dashboard instead.
export async function grokUsage(key, request = fetch) {
  if (!key) throw new Error("Connect Grok Build in Providers to see usage.");
  const signal = AbortSignal.timeout(10000);
  async function post(path, token) {
    const response = await request("https://api2.cursor.sh/" + path, {
      method: "POST", redirect: "error", signal, body: "{}",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json",
        "Connect-Protocol-Version": "1", "X-Cursor-Client-Type": "cli" },
    });
    if (!response.ok) throw new Error("Could not load Grok Build usage.");
    return response.json();
  }
  const { accessToken } = await post("auth/exchange_user_api_key", key);
  if (!accessToken) throw new Error("Sign in to Grok Build again.");
  const { planUsage, billingCycleEnd } = await post("aiserver.v1.DashboardService/GetCurrentPeriodUsage", accessToken);
  const windows = [];
  for (const [id, name] of [["totalPercentUsed", "Total"], ["autoPercentUsed", "Auto"], ["apiPercentUsed", "API"]]) {
    const usedPercent = planUsage?.[id];
    if (Number.isFinite(usedPercent)) windows.push({ id, name, usedPercent, resetsAt: Number(billingCycleEnd) / 1000 || null });
  }
  if (!windows.length) throw new Error("Grok Build did not report plan limits for this account.");
  return { windows };
}
