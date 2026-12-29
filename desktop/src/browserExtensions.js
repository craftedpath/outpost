export const CHROME_WEB_STORE_URL = "https://chromewebstore.google.com/category/extensions";

/** The extension ID of a Chrome Web Store listing URL, or "" for any other page. */
export function webStoreListingId(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || !["chromewebstore.google.com", "chrome.google.com"].includes(parsed.hostname)) return "";
    return parsed.pathname.split("/").find((part) => /^[a-p]{32}$/.test(part)) || "";
  } catch {
    return "";
  }
}

/** Installed extensions whose name, description or ID contains the query. */
export function filterBrowserExtensions(extensions = [], query = "") {
  const needle = query.trim().toLowerCase();
  if (!needle) return extensions;
  return extensions.filter((extension) => [extension.name, extension.description, extension.id].some((value) => String(value || "").toLowerCase().includes(needle)));
}

/** CSS color for a Chrome badge color, which extensions set as a string or an RGBA byte array. */
export function badgeColor(value) {
  if (Array.isArray(value) && value.length >= 3) {
    const [red, green, blue, alpha = 255] = value.map(Number);
    return `rgba(${red}, ${green}, ${blue}, ${Math.round((alpha / 255) * 100) / 100})`;
  }
  return typeof value === "string" && value ? value : "";
}

/**
 * Toolbar entries for installed extensions that have an action. Per-tab title
 * and badge values from the extension win over its defaults for that tab.
 */
export function browserExtensionItems(extensions = [], actionState = {}, tabId = 0) {
  const actions = new Map((actionState?.actions || []).map((action) => [action.id, action]));
  return extensions
    .filter((extension) => extension.hasAction && !extension.error)
    .map((extension) => {
      const action = actions.get(extension.id) || {};
      const tab = (tabId && action.tabs?.[tabId]) || {};
      return {
        id: extension.id,
        name: extension.name,
        icon: extension.icon || "",
        title: tab.title || action.title || extension.name,
        badge: String(tab.text ?? action.text ?? ""),
        badgeColor: badgeColor(tab.color ?? action.color),
      };
    });
}
