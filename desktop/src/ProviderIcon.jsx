import { PROVIDER_ICONS } from "./providerIcons";

/** A provider's logo, or `fallback` when it has none. */
export function ProviderIcon({ providerId, fallback = null, className = "" }) {
  const icon = PROVIDER_ICONS[providerId];
  return icon ? <img className={className || undefined} src={icon} alt="" aria-hidden="true" /> : fallback;
}
