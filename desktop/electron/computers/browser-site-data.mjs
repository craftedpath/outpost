/**
 * Cookies and site data for one page in Outpost's browser session, for the
 * address bar's site info. Only http(s) pages count; anything else reads as
 * no data and clearing it does nothing.
 */

function siteOf(url) {
  try {
    const parsed = new URL(String(url || ""));
    return /^https?:$/.test(parsed.protocol) ? parsed : null;
  } catch {
    return null;
  }
}

export function createBrowserSiteData(browserSession) {
  async function count(url) {
    const site = siteOf(url);
    if (!site) return { cookies: 0 };
    const cookies = await browserSession.cookies.get({ url: site.href });
    return { cookies: cookies.length };
  }

  /** Removes the page's cookies, then the origin's storage (local storage, IndexedDB, cache, service workers). */
  async function clear(url) {
    const site = siteOf(url);
    if (!site) return { cookies: 0 };
    const cookies = await browserSession.cookies.get({ url: site.href });
    await Promise.all(cookies.map((cookie) => {
      const host = String(cookie.domain || site.hostname).replace(/^\./, "");
      const scheme = cookie.secure ? "https" : site.protocol.replace(":", "");
      return browserSession.cookies.remove(`${scheme}://${host}${cookie.path || "/"}`, cookie.name);
    }));
    await browserSession.clearStorageData({ origin: site.origin });
    return count(site.href);
  }

  return { count, clear };
}
