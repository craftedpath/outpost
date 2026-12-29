// Chrome Web Store support for Outpost's browser session. On an extension's listing page the
// store's own Add to Chrome button stays disabled outside Google Chrome, so Outpost puts its own
// Add to Outpost button in that spot and hides the "Switch to Chrome" banner. The button only
// sends the listing's extension ID: Outpost downloads the package, verifies both signatures and
// asks the user before anything installs. Nothing here runs outside the store's top frame.
const { ipcRenderer } = require("electron");

const STORE_ORIGIN = "https://chromewebstore.google.com";
const EXTENSION_ID = /^[a-p]{32}$/;

if (process.isMainFrame && location.origin === STORE_ORIGIN) {
  const invoke = (channel, ...args) => ipcRenderer.invoke(`outpost-webstore:${channel}`, ...args).catch(() => null);
  const listingId = () => (location.pathname.startsWith("/detail/") ? location.pathname.split("/").find((part) => EXTENSION_ID.test(part)) || "" : "");
  let host = null;
  let shownFor = "";
  let busy = false;

  const STYLE = `
    :host { all: initial; display: inline-flex; }
    button { display: inline-flex; align-items: center; gap: 8px; height: 40px; padding: 0 24px; border: 0; border-radius: 20px;
      font: 500 14px/20px "Google Sans", Roboto, Arial, sans-serif; letter-spacing: .1px; cursor: pointer;
      color: #fff; background: #0b57d0; }
    button:hover { background: #0a4fbd; box-shadow: 0 1px 2px rgba(0,0,0,.3), 0 1px 3px 1px rgba(0,0,0,.15); }
    button:focus-visible { outline: 2px solid #0b57d0; outline-offset: 2px; }
    button.is-remove { color: #0b57d0; background: #fff; box-shadow: inset 0 0 0 1px #747775; }
    button.is-remove:hover { background: #f2f6fc; }
    button:disabled { cursor: default; color: #1f1f1f61; background: #1f1f1f1f; box-shadow: none; }
    :host(.is-dark) button { color: #062e6f; background: #a8c7fa; }
    :host(.is-dark) button:hover { background: #bcd3fb; }
    :host(.is-dark) button.is-remove { color: #a8c7fa; background: transparent; box-shadow: inset 0 0 0 1px #8e918f; }
    :host(.is-dark) button:disabled { color: #e3e3e361; background: #e3e3e31f; }`;

  /** The store follows its own theme, not the OS setting, so read the page's background. */
  function pageIsDark() {
    const color = getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g)?.map(Number) || [255, 255, 255];
    return (0.2126 * color[0] + 0.7152 * color[1] + 0.0722 * color[2]) / 255 < 0.5;
  }

  /** The store's own install button on this listing, found by its label. */
  function storeButton() {
    return [...document.querySelectorAll("button")].find((node) => node !== host && /^(Add to|Remove from) Chrome$/i.test(node.innerText.trim()));
  }

  /**
   * Hides the store's Chrome promotions: the "Switch to Chrome to install" banner with its
   * Install Chrome link, and the "Switch to Chrome?" prompt with No thanks and Yes.
   */
  function hideSwitchBanner() {
    const matches = document.evaluate("//*[contains(text(), 'Switch to Chrome')]", document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
    for (let index = 0; index < matches.snapshotLength; index++) {
      let node = matches.snapshotItem(index);
      while (node && node !== document.body && !/Install Chrome|No thanks/i.test(node.textContent || "")) node = node.parentElement;
      if (node && node !== document.body && (node.textContent || "").length < 300) node.style.display = "none";
    }
  }

  async function render() {
    const id = listingId();
    hideSwitchBanner();
    const anchor = storeButton();
    if (!id || !anchor) {
      if (!id && host) { host.remove(); host = null; shownFor = ""; }
      return;
    }
    if (host && host.isConnected && shownFor === id && anchor.style.display === "none") return;
    shownFor = id;
    if (!host || !host.isConnected) {
      // The store enforces Trusted Types, so build nodes instead of assigning innerHTML.
      host = document.createElement("outpost-extension-install");
      const root = host.attachShadow({ mode: "open" });
      const style = document.createElement("style");
      style.textContent = STYLE;
      const button = document.createElement("button");
      button.type = "button";
      button.addEventListener("click", () => void act());
      root.append(style, button);
    }
    anchor.style.display = "none";
    host.classList.toggle("is-dark", pageIsDark());
    anchor.insertAdjacentElement("afterend", host);
    await refresh();
  }

  async function refresh() {
    const id = listingId();
    const button = host?.shadowRoot?.querySelector("button");
    if (!button || !id) return;
    const installed = Boolean(await invoke("installed", id));
    button.className = installed ? "is-remove" : "";
    button.textContent = busy ? (installed ? "Removing…" : "Adding…") : installed ? "Remove from Outpost" : "Add to Outpost";
    button.disabled = busy;
    button.dataset.installed = installed ? "1" : "";
  }

  async function act() {
    const id = listingId();
    const button = host?.shadowRoot?.querySelector("button");
    if (!id || !button || busy) return;
    const installed = button.dataset.installed === "1";
    busy = true;
    await refresh();
    try {
      await invoke(installed ? "remove" : "install", id);
    } finally {
      busy = false;
      await refresh();
    }
  }

  // The store is a single-page app: listings change without a new document.
  const schedule = (() => {
    let pending = false;
    return () => {
      if (pending) return;
      pending = true;
      // A timer, not requestAnimationFrame: a pane in the background never paints.
      setTimeout(() => { pending = false; void render(); }, 60);
    };
  })();
  window.addEventListener("DOMContentLoaded", () => {
    new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
    schedule();
  });
  window.navigation?.addEventListener?.("navigatesuccess", schedule);
}
