const BLOCKED_SCHEME = /^(javascript|data|file|blob|vbscript|about):/i;
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i;

export const MAX_RECENT_CODE_BROWSER_URLS = 8;

/** Phone preview: an iPhone-sized viewport plus Safari's user agent, so sites that sniff the agent serve their mobile markup too. */
export const MOBILE_PREVIEW_USER_AGENT = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

/**
 * One browser inspected element selection.
 * DOM context (tag, text, selector, snippet) plus a viewport rect used only
 * for the hover outline, numbered pins, and annotated screenshot.
 *
 * @typedef {object} BrowserElementSelection
 * @property {"element"} kind
 * @property {string} tag
 * @property {string} [text]
 * @property {string} [selector]
 * @property {string} [component]
 * @property {string} [snippet]
 * @property {string} [outerHTML]
 * @property {{ x: number, y: number, width: number, height: number }} [rect]
 */

export const DESIGN_ANNOTATION_IMAGE_NAME = "annotation.png";

/**
 * Short human label for an inspected element, shown in the comment box
 * and sent to the thread alongside the instruction.
 *
 * @param {BrowserElementSelection} [selection]
 * @returns {string}
 */
export function describeDesignSelection(selection) {
  if (!selection || typeof selection !== "object") return "the page";
  const comp = typeof selection.component === "string" ? selection.component.trim() : "";
  const tag = typeof selection.tag === "string" && selection.tag ? selection.tag.toLowerCase() : "";
  const text = typeof selection.text === "string" ? selection.text.trim().replace(/\s+/g, " ").slice(0, 60) : "";

  if (comp && text) return `<${comp}> "${text}"`;
  if (comp) return `<${comp}>`;
  if (tag && text) return `${tag} "${text}"`;
  if (tag) return `<${tag}> element`;
  if (selection.selector) return selection.selector;
  return "selected element";
}

/**
 * Format one inspected element comment for chat, ChatGPT annotation style.
 *
 * @param {BrowserElementSelection} selection
 * @param {string} comment
 * @param {number} [index]
 * @returns {string}
 */
export function formatDesignCommentLine(selection, comment, index) {
  const label = describeDesignSelection(selection);
  const note = typeof comment === "string" ? comment.trim() : "";
  const heading = Number.isInteger(index) && index >= 1 ? `Comment ${index} on ${label}:` : `- ${label}`;
  const parts = [heading];
  if (note && Number.isInteger(index) && index >= 1) parts.push(note);
  if (selection?.component) parts.push(`  component: <${selection.component}>`);
  if (selection?.selector) parts.push(`  selector: ${selection.selector}`);
  const snippet = selection?.snippet || (selection?.outerHTML ? selection.outerHTML.slice(0, 200) : "");
  if (snippet) parts.push(`  element: \`${snippet}\``);
  if (note && !(Number.isInteger(index) && index >= 1)) parts.push(`  comment: ${note}`);
  return parts.join("\n");
}

/**
 * Build the thread message for one or more inspected element comments.
 *
 * @param {{ url?: string, comments: Array<{ selection: BrowserElementSelection, comment: string }>, hasScreenshot?: boolean }} input
 * @returns {string}
 */
export function buildDesignCommentPrompt(input) {
  const comments = Array.isArray(input?.comments)
    ? input.comments.filter((item) => item && (item.comment?.trim() || item.selection))
    : [];
  const url = typeof input?.url === "string" ? input.url.trim() : "";
  const lines = comments.map((item, index) => formatDesignCommentLine(item.selection, item.comment, index + 1));
  const count = comments.length;
  const header = url
    ? `Browser annotations on ${url}${count > 1 ? ` (${count} comments)` : ""}:`
    : "Browser annotations:";
  const screenshotNote = input?.hasScreenshot
    ? "The attached screenshots show numbered outlines. Each annotation-N.png captures the target for Comment N. Apply these changes."
    : "";
  return [header, ...lines, screenshotNote].filter(Boolean).join("\n");
}

export function designCommentAttachment(screenshot) {
  const dataUrl = typeof screenshot?.dataUrl === "string" ? screenshot.dataUrl : "";
  if (!dataUrl.startsWith("data:image/")) return null;
  return {
    id: screenshot.id || "annotation",
    name: screenshot.name || DESIGN_ANNOTATION_IMAGE_NAME,
    kind: "image",
    mimeType: screenshot.mimeType || "image/png",
    dataUrl,
  };
}

/**
 * Fire-and-forget script in a <webview> guest. A webview does not reject when
 * it is detached or not yet attached: it throws synchronously from
 * getWebContentsId(), which `?.catch` cannot intercept. React unmounts the
 * element before it runs a component's effect cleanups, so an unguarded call
 * there throws inside React and blanks the whole app. Returns the script's
 * promise, or null when the guest could not run it.
 */
export function runGuestScript(guest, script) {
  try {
    const result = guest?.executeJavaScript?.(script);
    result?.catch?.(() => {});
    return result ?? null;
  } catch {
    return null;
  }
}

export async function captureWebviewScreenshot(guest) {
  if (!guest || typeof guest.capturePage !== "function") return null;
  try {
    const image = await guest.capturePage();
    if (image?.isEmpty?.()) return null;
    const dataUrl = typeof image?.toDataURL === "function" ? image.toDataURL() : "";
    return designCommentAttachment({
      name: DESIGN_ANNOTATION_IMAGE_NAME,
      mimeType: "image/png",
      dataUrl,
    });
  } catch {
    return null;
  }
}

/**
 * Guest-page element picker. Hover draws a fixed overlay around the element
 * under the cursor (ChatGPT-style). Click resolves with DOM context plus a
 * viewport rect for numbered pins and the annotated screenshot. Escape cancels.
 */
export const DESIGN_PICKER_SCRIPT = `(() => {
  window.__outpostDesignPickerCleanup?.();
  const getComponentName = (el) => {
    try {
      const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"));
      if (!key) return null;
      let fiber = el[key];
      while (fiber) {
        const type = fiber.type;
        if (typeof type === "function") {
          const name = type.displayName || type.name;
          if (name && name !== "Anonymous") return name;
        } else if (typeof type === "object" && type !== null) {
          const name = type.displayName || type.name || (type.render && (type.render.displayName || type.render.name));
          if (name) return name;
        }
        fiber = fiber.return;
      }
    } catch {
      return null;
    }
    return null;
  };

  const getSelector = (el) => {
    if (!el || el === document.documentElement || el === document.body) {
      return el === document.body ? "body" : "html";
    }
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && node !== document.documentElement) {
      let part = node.tagName.toLowerCase();
      if (node.id) {
        part += "#" + CSS.escape(node.id);
        parts.unshift(part);
        break;
      }
      const classes = typeof node.className === "string" ? node.className.trim().split(/\\s+/).filter(Boolean).slice(0, 2) : [];
      if (classes.length) part += "." + classes.map((name) => CSS.escape(name)).join(".");
      const parent = node.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter((s) => s.tagName === node.tagName);
        if (siblings.length > 1) part += ":nth-of-type(" + (siblings.indexOf(node) + 1) + ")";
      }
      parts.unshift(part);
      node = node.parentElement;
    }
    return parts.join(" > ");
  };

  const isOutpostOverlay = (el) => Boolean(el?.closest?.("[data-outpost-design-hover],[data-outpost-design-pins],[data-outpost-design-tip]"));

  return new Promise((resolve) => {
    let hovered = null;
    const box = document.createElement("div");
    box.setAttribute("data-outpost-design-hover", "true");
    box.style.cssText = "position:fixed;z-index:2147483646;pointer-events:none;border:2px solid #2f7bff;background:rgba(47,123,255,.14);box-sizing:border-box;display:none;";
    const tip = document.createElement("div");
    tip.setAttribute("data-outpost-design-tip", "true");
    tip.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;background:#111827;color:#fff;font:11px/1.4 ui-sans-serif,system-ui,sans-serif;padding:4px 8px;border-radius:6px;box-shadow:0 4px 12px rgba(0,0,0,.3);white-space:nowrap;display:none;";
    const mount = document.documentElement || document.body;
    mount.appendChild(box);
    mount.appendChild(tip);

    const tipLabel = (el) => {
      if (!el || el.nodeType !== 1) return "the page";
      const comp = getComponentName(el);
      const tag = el.tagName ? el.tagName.toLowerCase() : "element";
      let name = tag;
      if (el.id) name += "#" + el.id;
      else if (typeof el.className === "string" && el.className.trim()) {
        const classes = el.className.trim().split(/\\s+/).filter(Boolean).slice(0, 2);
        if (classes.length) name += "." + classes.map((name) => CSS.escape(name)).join(".");
      }
      if (comp) return "<" + comp + "> " + name;
      return name;
    };

    const placeOverlay = (el, event) => {
      if (!el || el.nodeType !== 1) {
        box.style.display = "none";
        tip.style.display = "none";
        return;
      }
      const rect = el.getBoundingClientRect();
      box.style.display = "block";
      box.style.left = rect.x + "px";
      box.style.top = rect.y + "px";
      box.style.width = Math.max(0, rect.width) + "px";
      box.style.height = Math.max(0, rect.height) + "px";
      tip.textContent = tipLabel(el);
      tip.style.display = "block";
      const pad = 14;
      const tipWidth = tip.offsetWidth || 140;
      const tipHeight = tip.offsetHeight || 24;
      let left = (event?.clientX ?? rect.x) + pad;
      let top = (event?.clientY ?? (rect.y + rect.height)) + 8;
      if (left + tipWidth > window.innerWidth) left = Math.max(8, (event?.clientX ?? rect.x) - tipWidth - 8);
      if (top + tipHeight > window.innerHeight) top = Math.max(8, (event?.clientY ?? rect.y) - tipHeight - 8);
      tip.style.left = left + "px";
      tip.style.top = top + "px";
    };

    const cursorBefore = document.documentElement.style.cursor;
    document.documentElement.style.cursor = "crosshair";

    const cleanup = () => {
      resolve(null);
      window.__outpostDesignPickerCleanup = null;
      document.documentElement.style.cursor = cursorBefore;
      box.remove();
      tip.remove();
      window.removeEventListener("mouseover", onHover, true);
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("pointerdown", suppressAction, true);
      window.removeEventListener("mousedown", suppressAction, true);
      window.removeEventListener("pointerup", suppressAction, true);
      window.removeEventListener("mouseup", suppressAction, true);
      window.removeEventListener("mousemove", onMove, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("keydown", onKey, true);
    };

    const onHover = (event) => {
      if (isOutpostOverlay(event.target)) return;
      hovered = event.target;
      placeOverlay(hovered, event);
    };

    const onMove = (event) => {
      if (hovered) placeOverlay(hovered, event);
    };

    const onScroll = () => {
      if (hovered) placeOverlay(hovered);
    };

    const describe = (el) => {
      const tag = el.tagName ? el.tagName.toLowerCase() : "";
      const raw = (el.innerText || el.textContent || "").replace(/\\s+/g, " ").trim();
      const component = getComponentName(el);
      const selector = getSelector(el);
      const bounds = el.getBoundingClientRect();
      let snippet = "";
      try {
        const clone = el.cloneNode(false);
        const shortText = raw.slice(0, 60);
        if (shortText) clone.textContent = shortText;
        snippet = clone.outerHTML || "";
      } catch {
        snippet = (el.outerHTML || "").slice(0, 200);
      }
      if (!snippet && el.outerHTML) {
        snippet = el.outerHTML.slice(0, 200);
      }
      window.__outpostDesignElementSequence = (window.__outpostDesignElementSequence || 0) + 1;
      const elementId = String(window.__outpostDesignElementSequence);
      window.__outpostDesignElements ??= new Map();
      window.__outpostDesignElements.set(elementId, el);
      return {
        elementId,
        kind: "element",
        tag,
        text: raw.slice(0, 140),
        selector,
        snippet,
        outerHTML: (el.outerHTML || "").slice(0, 500),
        component: component || undefined,
        rect: {
          x: Math.round(bounds.x),
          y: Math.round(bounds.y),
          width: Math.round(Math.max(0, bounds.width)),
          height: Math.round(Math.max(0, bounds.height)),
        },
      };
    };

    const suppressAction = (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };

    const onClick = (event) => {
      if (isOutpostOverlay(event.target)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const result = describe(event.target);
      resolve(result);
      cleanup();
    };

    const onKey = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        cleanup();
        resolve(null);
      }
    };

    window.__outpostDesignPickerCleanup = cleanup;
    window.addEventListener("mouseover", onHover, true);
    window.addEventListener("click", onClick, true);
    window.addEventListener("pointerdown", suppressAction, true);
    window.addEventListener("mousedown", suppressAction, true);
    window.addEventListener("pointerup", suppressAction, true);
    window.addEventListener("mouseup", suppressAction, true);
    window.addEventListener("mousemove", onMove, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("keydown", onKey, true);
  });
})();`;

export function designAnnotationPinsScript(pins = []) {
  const payload = JSON.stringify((Array.isArray(pins) ? pins : []).map((pin, index) => {
    const rect = pin?.rect && typeof pin.rect === "object" ? pin.rect : pin;
    return {
      index: index + 1,
      elementId: typeof pin?.elementId === "string" ? pin.elementId : "",
      selector: typeof pin?.selector === "string" ? pin.selector : "",
      x: Number(rect?.x) || 0,
      y: Number(rect?.y) || 0,
      width: Number(rect?.width) || 0,
      height: Number(rect?.height) || 0,
    };
  }).filter((pin) => pin.width > 0 && pin.height > 0));
  return `(() => {
    window.__outpostDesignPinsCleanup?.();
    const pins = ${payload};
    if (!pins.length) return false;
    const root = document.createElement("div");
    root.setAttribute("data-outpost-design-pins", "true");
    root.style.cssText = "position:fixed;inset:0;z-index:2147483645;pointer-events:none;";
    const boxes = pins.map((pin) => {
      const box = document.createElement("div");
      box.style.cssText = "position:absolute;border:2px solid #2f7bff;background:rgba(47,123,255,.14);box-sizing:border-box;";
      const badge = document.createElement("div");
      badge.textContent = String(pin.index);
      badge.style.cssText = "position:absolute;top:-10px;left:-10px;width:20px;height:20px;border-radius:999px;background:#2f7bff;color:#fff;font:700 11px/20px ui-sans-serif,system-ui,sans-serif;text-align:center;";
      box.appendChild(badge);
      root.appendChild(box);
      return { pin, box };
    });
    let valid = true;
    let frame;
    const layout = () => {
      valid = true;
      for (const item of boxes) {
        let rect = item.pin;
        const selected = item.pin.elementId ? window.__outpostDesignElements?.get(item.pin.elementId) : null;
        if (item.pin.elementId && !selected?.isConnected) {
          valid = false;
          item.box.style.display = "none";
          continue;
        }
        if (selected) {
          rect = selected.getBoundingClientRect();
        } else if (item.pin.selector) {
          try {
            const el = document.querySelector(item.pin.selector);
            if (el) {
              const next = el.getBoundingClientRect();
              rect = { x: next.x, y: next.y, width: next.width, height: next.height };
            }
          } catch {}
        }
        item.box.style.display = "block";
        item.box.style.left = rect.x + "px";
        item.box.style.top = rect.y + "px";
        item.box.style.width = Math.max(0, rect.width) + "px";
        item.box.style.height = Math.max(0, rect.height) + "px";
      }
    };
    const refresh = () => { layout(); frame = requestAnimationFrame(refresh); };
    refresh();
    document.documentElement.appendChild(root);
    window.addEventListener("scroll", layout, true);
    window.addEventListener("resize", layout);
    window.__outpostDesignPinsCleanup = () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", layout, true);
      window.removeEventListener("resize", layout);
      root.remove();
      window.__outpostDesignPinsCleanup = null;
    };
    return valid;
  })();`;
}

export function designCommentPosition(rect, viewport, bubble) {
  const inset = 12;
  const gap = 12;
  const width = Math.min(320, Math.max(0, viewport.width - inset * 2));
  const height = bubble.height || 180;
  const maxLeft = Math.max(inset, viewport.width - width - inset);
  const maxTop = Math.max(inset, viewport.height - height - inset);
  let left = rect.x + rect.width + gap;
  let top = rect.y;
  if (left > maxLeft) {
    if (rect.x - width - gap >= inset) left = rect.x - width - gap;
    else {
      left = rect.x;
      top = rect.y + rect.height + gap;
      if (top > maxTop) top = rect.y - height - gap;
    }
  }
  return { left: Math.max(inset, Math.min(left, maxLeft)), top: Math.max(inset, Math.min(top, maxTop)), width };
}

export function designSelectionRectScript(selection) {
  return `(() => {
    const el = window.__outpostDesignElements?.get(${JSON.stringify(selection.elementId || "")});
    if (!el?.isConnected) return null;
    const { x, y, width, height } = el.getBoundingClientRect();
    return { x, y, width, height };
  })();`;
}

export function designAnnotationFocusScript(selection) {
  return `(() => {
    const el = window.__outpostDesignElements?.get(${JSON.stringify(selection.elementId || "")});
    if (!el?.isConnected) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    return true;
  })();`;
}

export const DESIGN_CANCEL_SCRIPT = `(() => {
  window.__outpostDesignPickerCleanup?.();
  window.__outpostDesignPinsCleanup?.();
  window.__outpostDesignElements?.clear();
})();`;

/**
 * The address shown while the browser's address field is not focused. Like
 * Chrome, it hides the scheme, a leading www., and a bare trailing slash.
 */
export function displayBrowserUrl(url = "") {
  return String(url || "").replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/^([^/?#]+)\/$/, "$1");
}

/**
 * Safari's simplified address, shown centered while the field is not focused:
 * only the host (with any port), without a leading www.
 */
export function codeBrowserHostLabel(url = "") {
  try {
    return new URL(url).host.replace(/^www\./i, "");
  } catch {
    return displayBrowserUrl(url);
  }
}

/**
 * What site info says about a page's connection: https is secure, a dev server
 * on this Mac is local, and plain http anywhere else is not secure.
 */
export function codeBrowserSiteConnection(url = "") {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return { kind: "insecure", label: "Connection is not secure", detail: "This address could not be read." };
  }
  const host = parsed.host.replace(/^www\./i, "");
  if (parsed.protocol === "https:") return { kind: "secure", label: "Connection is secure", detail: `Your information, like passwords, is private when it is sent to ${host}.` };
  if (LOCAL_HOST.test(parsed.host)) return { kind: "local", label: "Local server", detail: "This page comes from a server on this Mac, so nothing leaves your computer. It is not encrypted." };
  return { kind: "insecure", label: "Connection is not secure", detail: `Do not enter passwords or payment details on ${host}. Anyone on the network could read them.` };
}

/**
 * Turns a URL-bar value into a navigable http(s) address. Search queries and
 * dangerous schemes are rejected so the Code browser cannot load file or script URLs.
 */
export function normalizeCodeBrowserUrl(value = "") {
  const trimmed = String(value || "").trim();
  if (!trimmed) return "";
  if (BLOCKED_SCHEME.test(trimmed)) return "";
  if (trimmed.startsWith("//")) {
    const next = `https:${trimmed}`;
    return /^https:\/\//i.test(next) ? next : "";
  }
  if (LOCAL_HOST.test(trimmed)) return `http://${trimmed}`;
  if (HAS_SCHEME.test(trimmed)) {
    return /^https?:\/\//i.test(trimmed) ? trimmed : "";
  }
  return `https://${trimmed}`;
}

export const CODE_BROWSER_SEARCH_ENGINES = [
  { value: "google", label: "Google", url: "https://www.google.com/search?q=" },
  { value: "duckduckgo", label: "DuckDuckGo", url: "https://duckduckgo.com/?q=" },
  { value: "bing", label: "Bing", url: "https://www.bing.com/search?q=" },
];

export function normalizeCodeBrowserSearchEngine(value = "") {
  return CODE_BROWSER_SEARCH_ENGINES.some((engine) => engine.value === value) ? value : "google";
}

export function codeBrowserSearchUrl(query = "", engine = "google") {
  const base = CODE_BROWSER_SEARCH_ENGINES.find((item) => item.value === normalizeCodeBrowserSearchEngine(engine)).url;
  return `${base}${encodeURIComponent(String(query || "").trim())}`;
}

/**
 * Whether address-bar text is a search rather than an address, like Chrome's
 * omnibox: a leading "?", any space, or one word with no dot, port, path or scheme.
 */
export function codeBrowserTextIsSearch(value = "") {
  const text = String(value || "").trim();
  if (!text) return false;
  if (text.startsWith("?")) return true;
  if (/^https?:\/\//i.test(text) || LOCAL_HOST.test(text)) return false;
  if (/\s/.test(text)) return true;
  return !/[.:/]/.test(text);
}

/** What the address field opens: a search page for search text, otherwise the address. */
export function codeBrowserAddressTarget(value = "", engine = "google") {
  const text = String(value || "").trim();
  if (!codeBrowserTextIsSearch(text)) return normalizeCodeBrowserUrl(text);
  const query = text.replace(/^\?\s*/, "");
  return query ? codeBrowserSearchUrl(query, engine) : "";
}

function canonicalizeCodeBrowserUrl(value = "") {
  const href = normalizeCodeBrowserUrl(value);
  if (!href) return "";
  try {
    const parsed = new URL(href);
    const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
    const port = parsed.port ? `:${parsed.port}` : "";
    const path = (parsed.pathname || "/").replace(/\/+$/, "") || "/";
    return `${parsed.protocol}//${host}${port}${path}${parsed.search}`;
  } catch {
    return href;
  }
}

export function normalizeRecentCodeBrowserUrls(recent = []) {
  if (!Array.isArray(recent)) return [];
  const seen = new Set();
  const next = [];
  for (const item of recent) {
    const href = normalizeCodeBrowserUrl(item);
    const key = canonicalizeCodeBrowserUrl(href);
    if (!href || !key || seen.has(key)) continue;
    seen.add(key);
    next.push(href);
    if (next.length >= MAX_RECENT_CODE_BROWSER_URLS) break;
  }
  return next;
}

export function rememberCodeBrowserUrl(recent = [], url = "") {
  const href = normalizeCodeBrowserUrl(url);
  const current = Array.isArray(recent) ? recent : [];
  if (!href) return normalizeRecentCodeBrowserUrls(current);
  return normalizeRecentCodeBrowserUrls([href, ...current]);
}

export function codeBrowserRecentEntry(url = "") {
  const href = normalizeCodeBrowserUrl(url);
  if (!href) return null;
  try {
    const parsed = new URL(href);
    const host = `${parsed.hostname.replace(/^www\./i, "")}${parsed.port ? `:${parsed.port}` : ""}`;
    const path = `${parsed.pathname || "/"}${parsed.search || ""}`;
    return { href, host, path: path === "/" ? "" : path };
  } catch {
    return { href, host: href, path: "" };
  }
}

/**
 * What the address field's history dropdown offers. `query` is only what the
 * user has typed since the page last changed (blank shows everything); the
 * page already open is left out, and matches are newest first. It never
 * lists more than the history itself keeps (the latest eight).
 */
export function filterCodeBrowserHistory(recent = [], { query = "", currentUrl = "", limit = MAX_RECENT_CODE_BROWSER_URLS } = {}) {
  const needle = String(query || "").trim().toLowerCase();
  const current = canonicalizeCodeBrowserUrl(currentUrl);
  const entries = [];
  for (const item of Array.isArray(recent) ? recent : []) {
    const entry = codeBrowserRecentEntry(item);
    if (!entry) continue;
    if (current && canonicalizeCodeBrowserUrl(entry.href) === current) continue;
    if (needle && !`${entry.host}${entry.path}`.toLowerCase().includes(needle) && !entry.href.toLowerCase().includes(needle)) continue;
    entries.push(entry);
    if (entries.length >= limit) break;
  }
  return entries;
}

export function codeBrowserUsesWebview(api = globalThis.window?.outpost) {
  return Boolean(api);
}

/**
 * Whether a page is the end of an app's sign-in on this Mac: a page served on
 * the loopback address at /oauth/callback, where Outpost's account sign-in and
 * its connectors' sign-ins return. Once a tab reaches it the code has been
 * handed over, so the tab has nothing left to show.
 */
export function isLoopbackOAuthCallback(url = "") {
  try {
    const parsed = new URL(String(url));
    return parsed.protocol === "http:"
      && ["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname)
      && parsed.pathname === "/oauth/callback";
  } catch {
    return false;
  }
}
