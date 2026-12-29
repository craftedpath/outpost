import { modelSpeedAvailability, supportsSpeedTransport } from "../../src/modelSpeed.js";

export function piSpeedTier(model, speedMode) {
  if (speedMode === "fast") {
    const availability = modelSpeedAvailability(model);
    if (availability.status !== "supported") {
      throw Object.assign(new Error(`Fast isn't available for ${model.name || model.id || "this model"}. Choose Standard and retry.`), { code: "SPEED_UNAVAILABLE" });
    }
    return availability.tier;
  }
  return speedMode === "standard" && supportsSpeedTransport(model) ? "default" : null;
}

/**
 * A run-local runtime wrapper. Pi's streamSimple drops provider-only options
 * such as serviceTier, so apply the tier to the final outgoing payload instead.
 * Keep Pi's payload and stream observers, auth, cache keys and reasoning intact.
 * Never mutate the shared runtime: concurrent threads can use different speeds.
 */
export function withPiSpeedMode(runtime, speedMode, { onEvent = () => {} } = {}) {
  if (speedMode !== "standard" && speedMode !== "fast") return runtime;
  let notifiedFallback = false;
  return new Proxy(runtime, {
    get(target, key) {
      if (key === "streamSimple") return (model, context, options = {}) => {
        const tier = piSpeedTier(model, speedMode);
        if (!tier) return target.streamSimple(model, context, options);
        return target.streamSimple(model, context, {
          ...options,
          async onPayload(payload, requestModel) {
            const transformed = await options.onPayload?.(payload, requestModel);
            const request = { ...(transformed ?? payload) };
            if (speedMode === "standard" && model.provider === "openai-codex") delete request.service_tier;
            else request.service_tier = tier;
            return request;
          },
          async onProviderStreamEvent(data, requestModel) {
            await options.onProviderStreamEvent?.(data, requestModel);
            if (speedMode === "fast" && !notifiedFallback && data?.type === "response.completed" && data.response?.service_tier === "default") {
              notifiedFallback = true;
              onEvent({ type: "run.speed_fallback", requested: "fast", actual: "standard", model: model.id, providerId: model.provider });
            }
          },
        });
      };
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
