import { createOutpostCredentialStore, serializePiCredential } from "./pi-credentials.mjs";
import { createPiAuthInteraction, envApiKey } from "./pi-auth.mjs";
import {
  AI_PROVIDERS,
  FEATURED_PROVIDER_IDS,
  maskedApiKey,
  migrateProviderId,
  providerDefinition,
} from "./pi-providers.mjs";
import { outpostAgentDir } from "./pi-paths.mjs";
import { completeWithPi } from "./pi-complete.mjs";
import { resolveListedModel } from "./model-preferences.mjs";

export function connectedProviderIds(credentials = [], { hasConfiguredAuth } = {}) {
  const ids = new Set();
  for (const item of credentials) {
    const id = migrateProviderId(item?.providerId || item?.provider);
    if (id) ids.add(id);
  }
  for (const id of FEATURED_PROVIDER_IDS) {
    if (typeof hasConfiguredAuth === "function" && hasConfiguredAuth(id)) ids.add(id);
  }
  return [...ids];
}

/**
 * Pi keeps each provider's pi.dev catalog for four hours and only refetches when
 * asked. Outpost revalidates connected catalogs this often with an ETag request,
 * so a new OpenRouter model shows up without opening Models settings.
 */
export const CATALOG_REVALIDATE_MS = 60 * 60 * 1000;

/** Providers another runtime runs; Pi's catalog and credentials for them are ignored. */
const NOT_ON_PI = new Set(["openai-codex", "google-antigravity", "grok-build"]);

export function piProviderStatusShape({
  providerId,
  model,
  groups = [],
  connectedIds = [],
  credentialById = {},
  search,
} = {}) {
  const id = migrateProviderId(providerId) || FEATURED_PROVIDER_IDS[0];
  const provider = providerDefinition(id);
  const group = groups.find((item) => item.id === id);
  const models = group?.models || [];
  const selected = resolveListedModel(models, model);
  const configured = connectedIds.includes(id);
  return {
    providerId: id,
    providerLabel: provider.label,
    configured,
    model: selected,
    modelLabel: models.find((option) => option.value === selected)?.label || null,
    models,
    catalog: models,
    disabledModels: [],
    handoffModel: null,
    handoffModelLabel: null,
    handoffModels: [],
    source: configured ? (credentialById[id]?.type === "oauth" ? "oauth" : "keychain") : null,
    savedProviderIds: connectedIds,
    providerGroups: groups.filter((item) => connectedIds.includes(item.id) || item.id === id),
    savedApiKeyMasks: Object.fromEntries(
      connectedIds.map((candidate) => [candidate, maskedApiKey(candidate, credentialById[candidate]?.key || "saved")]),
    ),
    openRouterRouting: { mode: "auto", provider: "", allowFallbacks: true },
    openRouterInferenceProviders: [],
    search,
  };
}

export async function createPiHost({
  userDataPath,
  getProviderId = () => FEATURED_PROVIDER_IDS[0],
  setProviderId = () => {},
  getModel = () => null,
  setModel = () => {},
  readSecret = () => null,
  writeSecret = () => {},
  deleteSecret = () => {},
  listSecretIds = () => FEATURED_PROVIDER_IDS,
  openExternal = async () => {},
  env = process.env,
  allowModelNetwork = true,
  signInTimeoutMs = 10 * 60_000,
  catalogRevalidateMs = CATALOG_REVALIDATE_MS,
  now = () => Date.now(),
} = {}) {
  let activeSignIn = null;
  let catalogRevalidation = null;
  let catalogRevalidatedAt = Number.NEGATIVE_INFINITY;
  const credentials = createOutpostCredentialStore({
    readSecret: async (providerId) => {
      const stored = await readSecret(providerId);
      if (stored) return stored;
      const fromEnv = envApiKey(providerId, env);
      return fromEnv || null;
    },
    writeSecret,
    deleteSecret,
  });
  credentials.listIds = () => {
    const ids = new Set([
      ...FEATURED_PROVIDER_IDS,
      ...((typeof listSecretIds === "function" ? listSecretIds() : []) || []).map(migrateProviderId),
    ]);
    return [...ids].filter(Boolean);
  };

  const storedId = migrateProviderId(getProviderId()) || FEATURED_PROVIDER_IDS[0];
  if (storedId !== getProviderId()) setProviderId(storedId);

  const agentDir = outpostAgentDir(userDataPath);
  const { createOutpostModelRuntime, listPiProviderGroups, resolvePiModel } = await import("./pi-session.mjs");
  const modelRuntime = await createOutpostModelRuntime({
    credentials,
    agentDir,
    allowModelNetwork,
  });

  async function snapshot() {
    const listed = await modelRuntime.listCredentials().catch(() => []);
    // ChatGPT sign-in runs on Codex now (`codex-provider.mjs`), so Pi never reports it.
    const connectedIds = connectedProviderIds(listed, {
      hasConfiguredAuth: (id) => Boolean(
        modelRuntime.getProviderAuthStatus?.(id)?.configured
        || modelRuntime.hasConfiguredAuth?.(id),
      ),
    }).filter((id) => !NOT_ON_PI.has(id));
    const groups = (await listPiProviderGroups(modelRuntime, { connectedIds })).filter((group) => !NOT_ON_PI.has(group.id));
    const credentialById = {};
    for (const id of connectedIds) {
      const credential = await modelRuntime.credentials.read(id);
      credentialById[id] = credential?.type === "api_key"
        ? { type: "api_key", key: credential.key || "saved" }
        : { type: credential?.type || "oauth" };
    }
    return {
      connectedIds,
      groups,
      credentialById,
      providerId: migrateProviderId(getProviderId()) || FEATURED_PROVIDER_IDS[0],
      model: getModel(),
    };
  }

  return {
    modelRuntime,
    credentials,
    agentDir,
    snapshot,
    async status(extras = {}) {
      const current = await snapshot();
      return piProviderStatusShape({ ...current, ...extras });
    },
    async refresh({ force = false, providerId } = {}) {
      const providers = providerId ? [migrateProviderId(providerId)] : undefined;
      await modelRuntime.refresh({
        allowNetwork: allowModelNetwork,
        force,
        providers,
      }).catch(() => {});
      return snapshot();
    },
    /**
     * Refetches connected providers' catalogs at most once per
     * `catalogRevalidateMs`. Callers do not wait on it; the next status read
     * picks up the new models.
     */
    revalidateCatalogs() {
      if (!allowModelNetwork) return Promise.resolve(false);
      if (catalogRevalidation) return catalogRevalidation;
      if (now() - catalogRevalidatedAt < catalogRevalidateMs) return Promise.resolve(false);
      catalogRevalidatedAt = now();
      catalogRevalidation = (async () => {
        const { connectedIds } = await snapshot();
        if (!connectedIds.length) return false;
        await modelRuntime.refresh({ allowNetwork: true, force: true, providers: connectedIds });
        return true;
      })().catch(() => false).finally(() => { catalogRevalidation = null; });
      return catalogRevalidation;
    },
    async configure({ providerId, apiKey = "", makeDefault = true, openExternal: open = openExternal } = {}) {
      const id = migrateProviderId(providerId);
      const provider = providerDefinition(id);
      if (provider.requiresConnection) {
        // Pi leaves the sign-in deadline to the host, and an abandoned attempt
        // keeps its loopback callback port bound until it is aborted.
        activeSignIn?.abort();
        const controller = new AbortController();
        activeSignIn = controller;
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(signInTimeoutMs)]);
        try {
          await modelRuntime.login(id, "oauth", createPiAuthInteraction({ openExternal: open, signal }));
        } finally {
          if (activeSignIn === controller) activeSignIn = null;
        }
      } else {
        const key = String(apiKey || "").trim() || envApiKey(id, env);
        if (!key) throw new Error(`Enter a ${provider.label} API key.`);
        await credentials.modify(id, () => ({ type: "api_key", key }));
        try {
          await modelRuntime.setRuntimeApiKey(id, key);
        } catch (error) {
          const stored = await snapshot();
          if (!stored.connectedIds.includes(id)) throw error;
        }
      }
      await modelRuntime.refresh({ allowNetwork: true, force: true, providers: [id] }).catch(() => {});
      const current = await snapshot();
      const group = current.groups.find((item) => item.id === id);
      const selected = resolveListedModel(group?.models || [], makeDefault ? getModel() : null, group?.models?.[0]?.value);
      if (makeDefault) {
        setProviderId(id);
        if (selected) setModel(selected);
      }
      return snapshot();
    },
    /** `extraGroups` lists runtimes beside Pi, such as Claude Code, that can also be the default. */
    async selectModel({ providerId, model, extraGroups = [] } = {}) {
      const id = migrateProviderId(providerId || getProviderId());
      const current = await snapshot();
      const group = [...current.groups, ...extraGroups].find((item) => item.id === id);
      const models = group?.models || [];
      if (!models.some((option) => option.value === model)) throw new Error("Choose an enabled model.");
      setProviderId(id);
      setModel(model);
      return snapshot();
    },
    async signOut(providerId) {
      const id = migrateProviderId(providerId || getProviderId());
      await modelRuntime.logout(id).catch(() => {});
      await credentials.delete(id).catch(() => {});
      const current = await snapshot();
      if (migrateProviderId(getProviderId()) === id) {
        const next = current.connectedIds.find((candidate) => candidate !== id) || FEATURED_PROVIDER_IDS[0];
        setProviderId(next);
        const group = current.groups.find((item) => item.id === next);
        setModel(group?.models?.[0]?.value || null);
      }
      return snapshot();
    },
    async complete(options = {}) {
      return completeWithPi({ modelRuntime, ...options });
    },
    resolveModel(providerId, modelId) {
      return resolvePiModel(modelRuntime, providerId, modelId);
    },
  };
}

export { serializePiCredential, envApiKey };
