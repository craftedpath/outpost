import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { loadProviderUsage, summarizeUsage, supportsUsageCheck } from "./usageCheck";
import { createProviderUsageCache } from "./providerUsageCache";
import * as browserAiProvider from "./browserAiProviderClient";

const usageCache = createProviderUsageCache((id) => loadProviderUsage(id, { browserClient: browserAiProvider }));

/** The last known summary for a provider, without loading anything. */
export function cachedUsageSummary(providerId, { model = null } = {}) {
  const cached = usageCache.get(providerId);
  return cached?.data ? summarizeUsage(providerId, cached.data, { model }) : null;
}

/**
 * Loads and caches usage for one provider so the composer ring and its
 * popover share one request per provider. Cached results stay fresh
 * for two minutes; `refreshKey` changes force a reload after a run finishes.
 * `model` ({ value, label }) is the selected model, so limits scoped to other
 * models do not drive the summary tone.
 */
export function useProviderUsage(providerId, { available = true, refreshKey = 0, model = null } = {}) {
  const supported = available && supportsUsageCheck(providerId);
  const getSnapshot = () => supported ? usageCache.get(providerId) : null;
  const current = useSyncExternalStore(usageCache.subscribe, getSnapshot, getSnapshot);
  const loading = Boolean(current?.loading);
  const lastRefreshKey = useRef(refreshKey);

  const refresh = useCallback((options) => {
    if (supported) return usageCache.refresh(providerId, options);
  }, [providerId, supported]);

  const applyData = useCallback((data) => {
    if (supported && data) usageCache.applyData(providerId, data);
  }, [providerId, supported]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (lastRefreshKey.current === refreshKey) return;
    lastRefreshKey.current = refreshKey;
    refresh({ force: true });
  }, [refreshKey, refresh]);

  useEffect(() => {
    if (!supported) return undefined;
    const onFocus = () => refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [supported, refresh]);

  const currentData = current?.data;
  const modelValue = model?.value || "";
  const modelLabel = model?.label || "";
  const usageModel = useMemo(() => (modelValue || modelLabel ? { value: modelValue, label: modelLabel } : null), [modelValue, modelLabel]);
  const summary = useMemo(() => (currentData ? summarizeUsage(providerId, currentData, { model: usageModel }) : null), [providerId, currentData, usageModel]);
  return {
    providerId,
    model: usageModel,
    supported,
    loading,
    summary,
    error: current?.error || "",
    loadedAt: current?.loadedAt || 0,
    fromPrintedLimits: Boolean(currentData?.fromPrintedLimits),
    label: summary?.label || (loading ? "Checking usage…" : "Usage unavailable"),
    refresh,
    applyData,
  };
}
