import { createElement, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowClockwise, ArrowCounterClockwise, ArrowUp, BookOpen, Browsers, ChatCircle, ArrowLeft, ArrowRight, ArrowSquareOut, Check, ClipboardText, Code, Copy, CursorClick, CursorText, DeviceMobile, DownloadSimple, Globe, Link, MagnifyingGlass, Printer, Scissors, Trash, X } from "@phosphor-icons/react";
import { MOBILE_PREVIEW_USER_AGENT, DESIGN_CANCEL_SCRIPT, DESIGN_PICKER_SCRIPT, CODE_BROWSER_SEARCH_ENGINES, captureWebviewScreenshot, codeBrowserAddressTarget, codeBrowserHostLabel, codeBrowserSearchUrl, codeBrowserUsesWebview, filterCodeBrowserHistory, normalizeCodeBrowserSearchEngine, runGuestScript, designAnnotationPinsScript, designAnnotationFocusScript, designCommentPosition, designSelectionRectScript, normalizeCodeBrowserUrl } from "./codeBrowser";
import { browserContextMenuEntries, browserLoadError, browserTabTitleUpdate, browserZoomLabel, onBrowserBridge } from "./browserPage";
import { BrowserComment } from "./BrowserComment.jsx";
import { BrowserDownloads } from "./BrowserDownloads.jsx";
import { BrowserFindBar } from "./BrowserFindBar.jsx";
import { BrowserDownloadPrompt, BrowserLoadErrorPage, BrowserPermissionPrompt, BrowserSignInPrompt } from "./BrowserPagePrompts.jsx";
import { ContextMenu } from "./ContextMenu";
import { BrowserExtensionsMenu } from "./BrowserExtensionsMenu.jsx";
import { BrowserSiteInfo } from "./BrowserSiteInfo.jsx";
import { AgentCursor } from "./AgentCursor.jsx";
import { AgentScreen } from "./AgentScreen.jsx";
import { AgentUsePill, AgentUseVeil } from "./AgentUseOverlay.jsx";
import { agentPageState } from "./agentPill.js";
import { DomeMark } from "./DomeMark.jsx";
import { useAgentRunSlot } from "./agentRunSlots.js";
import { subscribeWebAgentUse } from "./webAgentBrowser.js";
import { BrowserLocalServers } from "./BrowserLocalServers.jsx";
import { Input } from "./Input";
import { MotionPresence } from "./Motion";
import { PopupSurface } from "./PopupSurface";

const CONTEXT_MENU_ICONS = {
  "replace-misspelling": Check,
  "add-to-dictionary": BookOpen,
  "open-tab": Browsers,
  "open-external": ArrowSquareOut,
  "copy-text": Link,
  download: DownloadSimple,
  "copy-image": Copy,
  search: MagnifyingGlass,
  undo: ArrowCounterClockwise,
  redo: ArrowClockwise,
  cut: Scissors,
  copy: Copy,
  paste: ClipboardText,
  "select-all": CursorText,
  back: ArrowLeft,
  forward: ArrowRight,
  reload: ArrowClockwise,
  print: Printer,
  inspect: Code,
};

/** Bolds the first place the typed text appears, as Chrome's omnibox and Envoy's address list do. */
function MarkedText({ text, query }) {
  const at = query ? text.toLowerCase().indexOf(query.toLowerCase()) : -1;
  if (at < 0) return text;
  return <>{text.slice(0, at)}<b>{text.slice(at, at + query.length)}</b>{text.slice(at + query.length)}</>;
}

export function CodeBrowserPanel({
  browserScope = "",
  codebase = "",
  agentRequestId = "",
  agentTabId = "",
  url = "",
  recentUrls = [],
  active = true,
  onUrlChange,
  onVisit,
  onLocation,
  onOpenExternal,
  onDesignComment,
  onManageExtensions,
  onStopAgent,
  onAgentUse,
  agentWaiting = false,
  needsYou = null,
  onAgentDone,
  onClose,
  onOpenTab,
  onPageState,
  searchEngine = "google",
}) {
  const [draft, setDraft] = useState(url);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [addressFocused, setAddressFocused] = useState(false);
  const selectOnFocusRef = useRef(false);
  const historyId = useId();
  const [loading, setLoading] = useState(false);
  const [canBack, setCanBack] = useState(false);
  const [canForward, setCanForward] = useState(false);
  const [designMode, setDesignMode] = useState(false);
  const [picking, setPicking] = useState(false);
  const [pendingSelection, setPendingSelection] = useState(null);
  const [commentImages, setCommentImages] = useState([]);
  const commentImagesRef = useRef([]);
  commentImagesRef.current = commentImages;
  const [commentDraft, setCommentDraft] = useState("");
  const [queuedComments, setQueuedComments] = useState([]);
  const [designError, setDesignError] = useState("");
  const [sending, setSending] = useState(false);
  const [commentPosition, setCommentPosition] = useState(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [editingIndex, setEditingIndex] = useState(null);
  const [mobileView, setMobileView] = useState(false);
  const mobileViewRef = useRef(false);
  const applyMobileViewRef = useRef(null);
  const [loadError, setLoadError] = useState(null);
  const [zoomFactor, setZoomFactor] = useState(1);
  const [find, setFind] = useState({ open: false, query: "", result: null, token: 0 });
  const [contextMenu, setContextMenu] = useState(null);
  // Back and Forward open the tab's history on right-click or a held press, like Chrome and Safari.
  const [navHistoryMenu, setNavHistoryMenu] = useState(null);
  const navHoldTimerRef = useRef(0);
  const suppressNavClickRef = useRef(false);
  const [prompts, setPrompts] = useState([]);
  const desktopUserAgentRef = useRef("");
  const stageRef = useRef(null);
  const bubbleRef = useRef(null);
  const frameRef = useRef(null);
  const inputRef = useRef(null);
  const commentRef = useRef(null);
  const commentDraftRef = useRef("");
  const onVisitRef = useRef(onVisit);
  const onLocationRef = useRef(onLocation);
  const designModeRef = useRef(designMode);
  const pendingSelectionRef = useRef(pendingSelection);
  const sendingRef = useRef(false);
  const pickAttemptRef = useRef(0);
  const cancelWaitRef = useRef(null);
  const pageRevisionRef = useRef(0);
  const useWebview = codeBrowserUsesWebview();
  const showAgentScreen = Boolean(agentTabId) && !useWebview;
  // Extensions address this page by its guest webContents id, the tab id Chrome extensions see.
  const [guestTabId, setGuestTabId] = useState(0);
  // The page the guest is actually on, which moves ahead of `url` when links navigate inside it.
  const [pageUrl, setPageUrl] = useState(url);
  const pageUrlRef = useRef(url);
  pageUrlRef.current = pageUrl;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  /** Electron sends every guest's agent pointer; keep only this panel's guest. */
  const guestPointer = useCallback((callback) => window.outpost?.onBrowserPointer?.((pointer) => {
    let webContentsId;
    try { webContentsId = frameRef.current?.getWebContentsId(); } catch { return; }
    if (webContentsId && pointer.webContentsId === webContentsId) callback(pointer);
  }), []);
  // The run using this page, keyed by the page it was reported for so a swapped guest or tab never inherits it.
  const agentUseKey = showAgentScreen ? `web:${agentTabId}` : useWebview && guestTabId ? `guest:${guestTabId}` : "";
  const [agentUse, setAgentUse] = useState({ key: "", runId: "" });
  const agentRunId = agentUse.key && agentUse.key === agentUseKey ? agentUse.runId : "";
  // Each live run gets its own cursor, frame and banner color, so several runs stay easy to tell apart.
  const agentRun = useAgentRunSlot(agentRunId);
  useEffect(() => {
    if (!agentUseKey) return undefined;
    const report = (runId) => setAgentUse((current) => (current.key === agentUseKey && current.runId === runId ? current : { key: agentUseKey, runId }));
    if (showAgentScreen) return subscribeWebAgentUse(agentTabId, report);
    const pick = (guests) => report(guests?.[guestTabId] || "");
    window.outpost?.browserAgentGuests?.().then(pick).catch(() => {});
    return window.outpost?.onBrowserAgentGuests?.(pick);
  }, [agentUseKey, showAgentScreen, agentTabId, guestTabId]);
  // Which of a run's pages it works in now; the rest it only holds. Before main says, every page in use reads as current.
  const [agentCurrentGuests, setAgentCurrentGuests] = useState(null);
  useEffect(() => {
    if (showAgentScreen || !useWebview) return undefined;
    const pick = (guests) => setAgentCurrentGuests(Array.isArray(guests) ? guests : null);
    window.outpost?.browserAgentCurrent?.().then(pick).catch(() => {});
    return window.outpost?.onBrowserAgentCurrent?.(pick);
  }, [showAgentScreen, useWebview]);
  const agentCurrent = Boolean(agentRunId) && (!agentCurrentGuests || showAgentScreen || agentCurrentGuests.includes(guestTabId));
  // The pane's tab strip marks this tab too; clear the mark if the panel unmounts mid-run.
  const onAgentUseRef = useRef(onAgentUse);
  onAgentUseRef.current = onAgentUse;
  useEffect(() => {
    onAgentUseRef.current?.(agentRunId, agentCurrent);
    return () => onAgentUseRef.current?.("", false);
  }, [agentRunId, agentCurrent]);
  // acting, held or waiting: drives the veil over the page and the pill on it.
  const agentState = agentPageState({ runId: agentRunId, current: agentCurrent, waiting: agentWaiting });
  // While the chat waits on a question about this page, the bar across its top asks it; the pill would repeat it.
  const needsYouBar = Boolean(url && needsYou && agentState === "waiting");
  useEffect(() => {
    const guest = frameRef.current;
    if (!guest || !useWebview || !window.outpost?.registerBrowserGuest) return;
    const register = () => {
      try {
        const webContentsId = guest.getWebContentsId();
        setGuestTabId(webContentsId);
        window.outpost.registerBrowserGuest({ webContentsId, scope: browserScope, requestId: agentRequestId }).catch(() => {});
      } catch { /* Registration waits for the guest to become ready. */ }
    };
    // did-attach registers pages that never reach dom-ready, such as a site that fails to load,
    // so the agent reads the error page instead of waiting for the inline browser to time out.
    for (const event of ["did-attach", "did-fail-load", "dom-ready"]) guest.addEventListener(event, register);
    register();
    return () => {
      for (const event of ["did-attach", "did-fail-load", "dom-ready"]) guest.removeEventListener(event, register);
    };
  }, [url, useWebview, browserScope, agentRequestId]);
  // Extensions act on the active tab. Showing this page makes it active without the page taking focus.
  useEffect(() => {
    if (active && guestTabId) window.outpost?.selectBrowserExtensionTab?.(guestTabId)?.catch(() => {});
  }, [active, guestTabId]);
  // A tab hidden for a while is unloaded to free its memory, and loads again when it is shown.
  const sleepingRef = useRef(false);
  useEffect(() => {
    if (active && guestTabId) window.outpost?.browserGuestShown?.({ webContentsId: guestTabId })?.catch(() => {});
  }, [active, guestTabId]);

  // What the tab strip shows for this page: its title, favicon and sound. Cleared when the panel goes away.
  const pageStateRef = useRef({ title: "", favicon: "", audible: false, muted: false, webContentsId: 0 });
  // The address field shows the host and this title at rest.
  const [restTitle, setRestTitle] = useState("");
  const onPageStateRef = useRef(onPageState);
  onPageStateRef.current = onPageState;
  const reportPage = useCallback((patch) => {
    const next = { ...pageStateRef.current, ...patch };
    if (Object.keys(next).every((key) => next[key] === pageStateRef.current[key])) return;
    pageStateRef.current = next;
    setRestTitle(next.title || "");
    onPageStateRef.current?.(next);
  }, []);
  // Set when the guest commits a new document, so a page without a title can fall back to its host.
  const newDocumentRef = useRef(true);
  useEffect(() => () => onPageStateRef.current?.(null), []);
  useEffect(() => {
    if (guestTabId) reportPage({ webContentsId: guestTabId });
  }, [guestTabId, reportPage]);

  // Page events: failed loads, crashes, title and favicon, find results, zoom, and right-click.
  useEffect(() => {
    const node = frameRef.current;
    if (!node || !useWebview || !url) return undefined;
    const handlers = {
      "did-start-navigation": (event) => {
        if (event.isMainFrame === false || event.isSameDocument) return;
        sleepingRef.current = false;
        setLoadError(null);
        setContextMenu(null);
        reportPage({ favicon: "" });
      },
      "did-fail-load": (event) => {
        if (event.isMainFrame === false) return;
        const failure = browserLoadError(event);
        if (failure) setLoadError(failure);
      },
      "render-process-gone": (event) => {
        setLoading(false);
        if (sleepingRef.current) return;
        setLoadError({ title: "This page crashed", detail: "Reload it to try again.", code: event.details?.reason || "", url: pageUrlRef.current, crashed: true });
      },
      "page-title-updated": (event) => {
        const title = browserTabTitleUpdate(pageStateRef.current.title, event.title, pageUrlRef.current, newDocumentRef.current);
        if (title) newDocumentRef.current = false;
        reportPage({ title });
      },
      "page-favicon-updated": (event) => reportPage({ favicon: (event.favicons || []).find((icon) => /^https?:|^data:image\//i.test(icon)) || "" }),
      "found-in-page": (event) => {
        const { activeMatchOrdinal = 0, matches = 0 } = event.result || {};
        setFind((current) => (current.open ? { ...current, result: { activeMatchOrdinal, matches } } : current));
      },
      "did-navigate": () => {
        newDocumentRef.current = true;
        try { setZoomFactor(node.getZoomFactor()); } catch { /* A detached guest keeps the last factor. */ }
      },
      // Electron reports the click in the Outpost window's coordinates, not the page's,
      // so the webview's own offset is already included.
      "context-menu": (event) => {
        const params = event.params || {};
        setContextMenu({ params, point: { x: params.x, y: params.y } });
      },
    };
    for (const [name, handler] of Object.entries(handlers)) node.addEventListener(name, handler);
    return () => {
      for (const [name, handler] of Object.entries(handlers)) node.removeEventListener(name, handler);
    };
  }, [url, useWebview, reportPage]);

  // A right-click menu closes when the page takes focus back, since clicks in the guest never reach this document.
  useEffect(() => {
    const node = frameRef.current;
    if (!contextMenu || !node) return undefined;
    const close = () => setContextMenu(null);
    node.addEventListener("focus", close);
    window.addEventListener("blur", close);
    return () => {
      node.removeEventListener("focus", close);
      window.removeEventListener("blur", close);
    };
  }, [contextMenu]);

  // What Electron reports for this guest: shortcuts the page handed back, sound, zoom from the View menu, Cmd+W, and prompts.
  useEffect(() => {
    if (!guestTabId) return undefined;
    const mine = (message) => message?.webContentsId === guestTabId;
    const unsubscribers = [
      onBrowserBridge("onBrowserGuestKey", (key) => {
        if (!mine(key) || !frameRef.current) return;
        frameRef.current.dispatchEvent(new KeyboardEvent("keydown", {
          key: key.key, code: key.code, shiftKey: key.shift, altKey: key.alt, metaKey: key.meta, ctrlKey: key.control, bubbles: true, cancelable: true,
        }));
      }),
      onBrowserBridge("onBrowserAudio", (audio) => {
        if (mine(audio)) reportPage({ audible: audio.audible, muted: audio.muted });
      }),
      onBrowserBridge("onBrowserGuestSleeping", (guest) => {
        if (mine(guest)) sleepingRef.current = true;
      }),
      onBrowserBridge("onBrowserZoom", (zoom) => {
        if (mine(zoom)) setZoomFactor(zoom.factor);
      }),
      onBrowserBridge("onBrowserCloseGuest", (request) => {
        if (mine(request)) onCloseRef.current?.();
      }),
      onBrowserBridge("onBrowserMobileGuest", (request) => {
        if (mine(request)) applyMobileViewRef.current?.(Boolean(request.mobile));
      }),
      onBrowserBridge("onBrowserPrompts", (list) => setPrompts((Array.isArray(list) ? list : []).filter(mine))),
    ];
    window.outpost?.browserPrompts?.().then((list) => setPrompts((Array.isArray(list) ? list : []).filter(mine))).catch(() => {});
    return () => { for (const unsubscribe of unsubscribers) unsubscribe(); };
  }, [guestTabId, reportPage]);


  onVisitRef.current = onVisit;
  onLocationRef.current = onLocation;
  designModeRef.current = designMode;
  pendingSelectionRef.current = pendingSelection;
  commentDraftRef.current = commentDraft;

  function exitDesignMode() {
    designModeRef.current = false;
    pickAttemptRef.current += 1;
    cancelWaitRef.current?.();
    try {
      runGuestScript(frameRef.current, DESIGN_CANCEL_SCRIPT);
    } catch {
      // The guest picker cleans itself up on its next click or Escape.
    }
    setDesignMode(false);
    setPicking(false);
    setDesignError("");
    pendingSelectionRef.current = null;
    setPendingSelection(null);
    setCommentDraft("");
    setCommentImages([]);
    setQueuedComments([]);
    setEditingIndex(null);
    setReviewOpen(false);
    setCommentPosition(null);
  }

  function clearQueuedComments() {
    setEditingIndex(null);
    setQueuedComments([]);
    setPendingSelection(null);
    setCommentDraft("");
    setCommentImages([]);
    if (designModeRef.current && useWebview) armElementPicker();
  }

  function removeQueuedComment(index) {
    setQueuedComments((prev) => prev.filter((_, itemIndex) => itemIndex !== index));
    if (editingIndex === index) {
      setEditingIndex(null);
      setPendingSelection(null);
      setCommentDraft("");
      setCommentImages([]);
      armElementPicker();
    } else if (editingIndex !== null && editingIndex > index) setEditingIndex(editingIndex - 1);
  }

  function editQueuedComment(index) {
    if (sendingRef.current) return;
    if (pendingSelection && (commentDraft.trim() || commentImages.length)) {
      setQueuedComments((previous) => editingIndex === null
        ? [...previous, { selection: pendingSelection, comment: commentDraft.trim(), images: commentImages }]
        : previous.map((item, i) => i === editingIndex ? { selection: pendingSelection, comment: commentDraft.trim(), images: commentImages } : item));
    }
    ++pickAttemptRef.current;
    cancelWaitRef.current?.();
    runGuestScript(frameRef.current, "window.__outpostDesignPickerCleanup?.();");
    setPicking(false);
    setEditingIndex(index);
    setPendingSelection(queuedComments[index].selection);
    setCommentDraft(queuedComments[index].comment);
    setCommentImages(queuedComments[index].images || []);
    setReviewOpen(false);
    runGuestScript(frameRef.current, designAnnotationFocusScript(queuedComments[index].selection));
  }

  function cancelComment() {
    setPendingSelection(null);
    pendingSelectionRef.current = null;
    setCommentDraft("");
    setCommentImages([]);
    commentDraftRef.current = "";
    setEditingIndex(null);
    armElementPicker();
  }

  useEffect(() => {
    setDraft(url);
    setPageUrl(url);
    if (url) onVisitRef.current?.(url);
  }, [url]);

  useEffect(() => {
    if (!active || agentRequestId) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  useEffect(() => {
    const node = frameRef.current;
    if (!node || !useWebview || !url) return undefined;

    function sync() {
      try {
        setDraft(node.getURL?.() || url);
        setPageUrl(node.getURL?.() || url);
        setCanBack(Boolean(node.canGoBack?.()));
        setCanForward(Boolean(node.canGoForward?.()));
      } catch {
        setCanBack(false);
        setCanForward(false);
      }
    }

    function visit() {
      sync();
      try {
        const next = normalizeCodeBrowserUrl(node.getURL?.() || "");
        if (next) onVisitRef.current?.(next);
        // The tab label follows the page; the src stays put so the guest does not reload.
        if (next) onLocationRef.current?.(next);
      } catch {
        // Guest URLs are best-effort; a missing getURL leaves recents unchanged.
      }
    }

    // Only main-frame navigation drives the loading bar. Subframe and late
    // resource loads would otherwise flash it on and off while the page loads.
    function onMainFrameStart(event) {
      if (event.isMainFrame === false) return;
      setLoading(true);
    }

    function onLoadsStopped() {
      setLoading(false);
      visit();
    }

    node.addEventListener("did-start-navigation", onMainFrameStart);
    node.addEventListener("did-navigate", visit);
    node.addEventListener("did-navigate-in-page", visit);
    node.addEventListener("did-stop-loading", onLoadsStopped);
    return () => {
      node.removeEventListener("did-start-navigation", onMainFrameStart);
      node.removeEventListener("did-navigate", visit);
      node.removeEventListener("did-navigate-in-page", visit);
      node.removeEventListener("did-stop-loading", onLoadsStopped);
    };
  }, [url, useWebview]);

  // The iframe fallback exposes no load events; raise the bar on each url
  // change and let the element's own load event clear it.
  useEffect(() => {
    if (useWebview || !url) return undefined;
    setLoading(!showAgentScreen);
    return undefined;
  }, [url, useWebview, showAgentScreen]);

  /**
   * The src stays on the last opened address while the guest follows links, so
   * reopening that same address would leave src unchanged and do nothing. Load
   * it in the guest instead, which also makes Enter on the current page reload.
   */
  function openAddress(next) {
    const guest = frameRef.current;
    if (next === url && useWebview && guest?.loadURL) {
      try {
        guest.loadURL(next).catch(() => {});
      } catch {
        // A guest that is not attached yet is already loading this src.
      }
      return;
    }
    onUrlChange?.(next);
  }

  function submit(event) {
    event.preventDefault();
    const next = codeBrowserAddressTarget(draft, searchEngine);
    if (!next) return;
    setDraft(next);
    closeHistory();
    openAddress(next);
  }

  // Untouched text (the page's own address) offers all of history; typing filters it.
  const historyQuery = draft === url ? "" : draft.trim();
  const historyEntries = useMemo(
    () => filterCodeBrowserHistory(recentUrls, { query: historyQuery, currentUrl: url }),
    [recentUrls, historyQuery, url],
  );
  const historyVisible = historyOpen && historyEntries.length > 0;
  // The page's own address: in-page navigation moves it while the `url` prop stays where the tab opened.
  const siteUrl = url ? pageUrl || url : "";
  const simplified = Boolean(siteUrl) && !addressFocused && draft === siteUrl;

  function closeHistory() {
    setHistoryOpen(false);
    setHistoryIndex(-1);
  }

  function pickHistory(entry) {
    setDraft(entry.href);
    closeHistory();
    openAddress(entry.href);
  }

  function changeDraft(event) {
    setDraft(event.target.value);
    setHistoryOpen(true);
    setHistoryIndex(-1);
  }

  function onAddressKeyDown(event) {
    if (event.key === "Escape" && historyVisible) {
      event.preventDefault();
      event.stopPropagation();
      closeHistory();
      return;
    }
    if (event.key === "Tab") {
      closeHistory();
      return;
    }
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && historyEntries.length) {
      event.preventDefault();
      const count = historyEntries.length;
      if (!historyVisible) {
        setHistoryOpen(true);
        setHistoryIndex(event.key === "ArrowDown" ? 0 : count - 1);
        return;
      }
      setHistoryIndex((index) => (event.key === "ArrowDown" ? (index + 1) % count : (index - 1 + count) % count));
      return;
    }
    if (event.key === "Enter" && historyVisible && historyIndex >= 0) {
      event.preventDefault();
      pickHistory(historyEntries[historyIndex]);
    }
  }

  function goBack() {
    frameRef.current?.goBack?.();
  }

  async function openNavHistoryMenu(direction, buttonEl) {
    if (!useWebview || !guestTabId || !buttonEl || !window.outpost?.browserNavHistory) return;
    try {
      const lists = await window.outpost.browserNavHistory({ webContentsId: guestTabId });
      const entries = Array.isArray(lists?.[direction]) ? lists[direction] : [];
      if (!entries.length) return;
      const rect = buttonEl.getBoundingClientRect();
      setNavHistoryMenu({ direction, entries, point: { x: Math.round(rect.left), y: Math.round(rect.bottom + 4) } });
    } catch {
      // The page is gone or has no history yet.
    }
  }

  function startNavHold(direction, event) {
    if (event.button !== 0 || !useWebview) return;
    const buttonEl = event.currentTarget;
    clearTimeout(navHoldTimerRef.current);
    navHoldTimerRef.current = window.setTimeout(() => {
      suppressNavClickRef.current = true;
      void openNavHistoryMenu(direction, buttonEl);
    }, 380);
  }

  function cancelNavHold() {
    clearTimeout(navHoldTimerRef.current);
    navHoldTimerRef.current = 0;
  }

  function goForward() {
    frameRef.current?.goForward?.();
  }

  function reload({ ignoreCache = false } = {}) {
    const guest = frameRef.current;
    // A failed or crashed page reloads the address it was trying to open.
    if (loadError && useWebview && guest?.loadURL) {
      setLoadError(null);
      try { guest.loadURL(loadError.url || pageUrl || url).catch(() => {}); } catch { /* Not attached yet. */ }
      return;
    }
    if (guest?.reload) {
      if (ignoreCache && guest.reloadIgnoringCache) guest.reloadIgnoringCache();
      else guest.reload();
      return;
    }
    if (url) onUrlChange?.(url);
  }

  function stop() {
    try { frameRef.current?.stop?.(); } catch { /* A detached guest has nothing loading. */ }
    setLoading(false);
  }

  function resetZoom() {
    try { frameRef.current?.setZoomFactor?.(1); } catch { /* Not attached yet. */ }
    setZoomFactor(1);
  }

  function focusAddress() {
    inputRef.current?.focus();
    inputRef.current?.select();
  }

  function openFind() {
    if (!url || !useWebview) return;
    setFind((current) => ({ ...current, open: true, token: current.token + 1 }));
  }

  /** `findNext` starts a new search in Electron; stepping through matches leaves it false. */
  function searchPage(query, { forward = true, findNext = false } = {}) {
    const guest = frameRef.current;
    if (!guest?.findInPage) return;
    try {
      if (!query) {
        guest.stopFindInPage("clearSelection");
        return;
      }
      guest.findInPage(query, { forward, findNext });
    } catch { /* Not attached yet. */ }
  }

  function changeFindQuery(query) {
    setFind((current) => ({ ...current, query, result: query ? current.result : null }));
    searchPage(query, { findNext: true });
  }

  function stepFind(direction) {
    if (!find.query) return;
    searchPage(find.query, { forward: direction > 0, findNext: false });
  }

  function closeFind() {
    try { frameRef.current?.stopFindInPage?.("keepSelection"); } catch { /* Not attached yet. */ }
    setFind((current) => ({ ...current, open: false, result: null }));
    frameRef.current?.focus?.();
  }

  function answerPrompt(answer) {
    setPrompts((current) => current.filter((prompt) => prompt.id !== answer.id));
    window.outpost?.answerBrowserPrompt?.(answer)?.catch?.(() => {});
    frameRef.current?.focus?.();
  }

  /** Runs one right-click menu entry against the page it was opened on. */
  function runContextAction(entry, params) {
    const guest = frameRef.current;
    if (!guest) return;
    const refocus = () => guest.focus?.();
    try {
      switch (entry.action) {
        case "replace-misspelling": guest.replaceMisspelling(entry.value); refocus(); break;
        case "add-to-dictionary": window.outpost?.addBrowserDictionaryWord?.(entry.value)?.catch?.(() => {}); refocus(); break;
        case "open-tab": onOpenTab?.(entry.value); break;
        case "open-external": onOpenExternal?.(entry.value); break;
        case "copy-text": navigator.clipboard?.writeText(entry.value).catch(() => {}); break;
        case "download": guest.downloadURL(entry.value); break;
        case "copy-image": window.outpost?.copyBrowserImage?.({ webContentsId: guestTabId, x: params.x, y: params.y })?.catch?.(() => {}); break;
        case "search": onOpenTab?.(codeBrowserSearchUrl(entry.value, searchEngine)); break;
        case "undo": guest.undo(); refocus(); break;
        case "redo": guest.redo(); refocus(); break;
        case "cut": guest.cut(); refocus(); break;
        case "copy": guest.copy(); refocus(); break;
        case "paste": guest.paste(); refocus(); break;
        case "select-all": guest.selectAll(); refocus(); break;
        case "back": goBack(); break;
        case "forward": goForward(); break;
        case "reload": reload(); break;
        case "print": guest.print?.()?.catch?.(() => {}); break;
        case "inspect": guest.inspectElement(params.x, params.y); break;
        default: break;
      }
    } catch {
      // The page went away while its menu was open.
    }
  }

  // Resizing the guest drives the site's responsive CSS; the user agent swap needs a reload to reach the server and page scripts.
  function applyMobileView(next) {
    if (next === mobileViewRef.current) return;
    mobileViewRef.current = next;
    setMobileView(next);
    const guest = frameRef.current;
    if (!useWebview || !guest?.setUserAgent) return;
    try {
      if (!desktopUserAgentRef.current) desktopUserAgentRef.current = guest.getUserAgent();
      guest.setUserAgent(next ? MOBILE_PREVIEW_USER_AGENT : desktopUserAgentRef.current);
      guest.reload();
    } catch {
      // A guest that is not ready yet keeps its agent; the viewport still resizes.
    }
  }
  applyMobileViewRef.current = applyMobileView;

  function toggleMobileView() {
    applyMobileView(!mobileViewRef.current);
  }

  function receivePick(selection) {
    setPicking(false);
    if (!selection) {
      exitDesignMode();
      return;
    }
    const note = commentDraftRef.current.trim();
    const current = pendingSelectionRef.current;
    const images = commentImagesRef.current;
    if (current && (note || images.length)) {
      setQueuedComments((prev) => [...prev, { selection: current, comment: note, images }]);
      setCommentDraft("");
      setCommentImages([]);
    }
    setEditingIndex(null);
    setCommentPosition(null);
    setPendingSelection(selection);
  }

  function armElementPicker() {
    const guest = frameRef.current;
    if (!guest?.executeJavaScript) {
      if (!useWebview) {
        setDesignError("Select element requires Outpost desktop.");
      }
      return false;
    }
    cancelWaitRef.current?.();
    const attempt = ++pickAttemptRef.current;
    const isCurrent = () => pickAttemptRef.current === attempt && designModeRef.current && frameRef.current === guest;
    setPicking(true);
    setDesignError("");
    const waitForReady = () => new Promise((resolve) => {
      let timer;
      const finish = () => {
        clearTimeout(timer);
        guest.removeEventListener?.("dom-ready", finish);
        if (cancelWaitRef.current === finish) cancelWaitRef.current = null;
        resolve();
      };
      try {
        if (!guest.isLoading?.()) return resolve();
        cancelWaitRef.current = finish;
        guest.addEventListener("dom-ready", finish, { once: true });
        timer = setTimeout(finish, 5000);
      } catch { finish(); }
    });
    Promise.resolve()
      .then(waitForReady)
      .then(() => isCurrent() ? guest.executeJavaScript(DESIGN_PICKER_SCRIPT) : null)
      .then((selection) => {
        if (isCurrent()) receivePick(selection);
      })
      .catch(() => {
        if (!isCurrent()) return;
        setPicking(false);
        setDesignError("Could not start the inspector. Reload the page or retry.");
      });
    return true;
  }

  function toggleDesignMode() {
    if (sendingRef.current) return;
    if (designModeRef.current) {
      exitDesignMode();
      return;
    }
    if (!useWebview || !url) return;
    designModeRef.current = true;
    setDesignMode(true);
    setPendingSelection(null);
    setCommentDraft("");
    setCommentImages([]);
    setDesignError("");
    if (useWebview) armElementPicker();
  }

  function queueComment() {
    if (sendingRef.current) return;
    const note = commentDraft.trim();
    if ((!note && !commentImages.length) || !pendingSelection) return;
    setQueuedComments((prev) => editingIndex === null ? [...prev, { selection: pendingSelection, comment: note, images: commentImages }] : prev.map((item, index) => index === editingIndex ? { selection: pendingSelection, comment: note, images: commentImages } : item));
    setEditingIndex(null);
    setPendingSelection(null);
    setCommentDraft("");
    setCommentImages([]);
    if (useWebview) armElementPicker();
  }

  async function sendComments() {
    if (sendingRef.current) return;
    const note = commentDraft.trim();
    const comments = [...queuedComments];
    if (pendingSelection && (note || commentImages.length)) {
      const item = { selection: pendingSelection, comment: note, images: commentImages };
      if (editingIndex === null) comments.push(item);
      else comments[editingIndex] = item;
    }
    if (comments.length === 0) return;
    sendingRef.current = true;
    setSending(true);
    setDesignError("");
    const revision = pageRevisionRef.current;
    const guest = frameRef.current;
    ++pickAttemptRef.current;
    cancelWaitRef.current?.();
    try {
      if (!guest || !useWebview) throw new Error("Annotations require Outpost desktop.");
      await guest.executeJavaScript("window.__outpostDesignPickerCleanup?.();");
      const pinned = await guest.executeJavaScript(designAnnotationPinsScript(comments.map((item) => item.selection)));
      if (!pinned) throw new Error("A selected element is no longer on the page. Clear the selections and select it again.");
      const screenshots = [];
      for (const [index, item] of comments.entries()) {
        if (revision !== pageRevisionRef.current || !designModeRef.current) return;
        const focused = await guest.executeJavaScript(designAnnotationFocusScript(item.selection));
        if (!focused) throw new Error("A selected element is no longer on the page. Clear the selections and select it again.");
        await guest.executeJavaScript("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
        const screenshot = await captureWebviewScreenshot(guest);
        if (revision !== pageRevisionRef.current || !designModeRef.current) return;
        if (!screenshot) throw new Error("Could not capture the page. Your comments are still here. Try Send again.");
        screenshots.push({ ...screenshot, id: `annotation-${index + 1}`, name: `annotation-${index + 1}.png` });
      }
      if (!onDesignComment) throw new Error("Could not send the annotations. Try again.");
      await onDesignComment({ url: guest.getURL(), comments, screenshots });
      if (revision === pageRevisionRef.current) exitDesignMode();
    } catch (error) {
      if (revision === pageRevisionRef.current && designModeRef.current) {
        setPicking(false);
        setDesignError(error.message || "Could not send the annotations. Try again.");
      }
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  function onCommentKeyDown(event) {
    if (event.key === "Enter" && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      sendComments();
      return;
    }
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      queueComment();
    }
  }

  function onPanelKeyDown(event) {
    if (event.key === "Escape" && designModeRef.current) {
      if (pendingSelection) cancelComment();
      else exitDesignMode();
      return;
    }
    if (event.key === "Escape" && find.open) {
      event.preventDefault();
      closeFind();
      return;
    }
    // Browser shortcuts while this pane has focus, including ones a focused page handed back through Electron.
    if ((event.metaKey || event.ctrlKey) && !event.altKey) {
      const key = event.key.toLowerCase();
      const page = Boolean(url);
      const handled = key === "l" ? (focusAddress(), true)
        : key === "r" && page ? (reload({ ignoreCache: event.shiftKey }), true)
          : key === "f" && page && useWebview && !event.shiftKey ? (openFind(), true)
            : key === "g" && find.open ? (stepFind(event.shiftKey ? -1 : 1), true)
              : key === "[" && page && !event.shiftKey ? (goBack(), true)
                : key === "]" && page && !event.shiftKey ? (goForward(), true)
                  : false;
      if (handled) {
        event.preventDefault();
        return;
      }
    }
    if ((event.metaKey || event.ctrlKey) && (event.key === "." || (event.shiftKey && event.key.toLowerCase() === "c"))) {
      event.preventDefault();
      toggleDesignMode();
    }
  }

  const commentVisible = Boolean(pendingSelection && commentPosition);
  useEffect(() => {
    if (commentVisible) commentRef.current?.focus();
  }, [pendingSelection, commentVisible]);

  useEffect(() => {
    if (!designMode || !useWebview || sending) return undefined;
    const pins = [
      ...queuedComments.map((item) => item.selection),
      ...(pendingSelection && editingIndex === null ? [pendingSelection] : []),
    ].filter((item) => item?.rect);
    runGuestScript(frameRef.current, designAnnotationPinsScript(pins));
    return undefined;
  }, [designMode, pendingSelection, queuedComments, useWebview, url, sending, editingIndex]);

  useEffect(() => {
    const node = frameRef.current;
    if (!node || !useWebview) return undefined;
    function invalidatePage(event) {
      if (event.isMainFrame === false) return;
      pageRevisionRef.current += 1;
      exitDesignMode();
    }
    node.addEventListener("did-start-navigation", invalidatePage);
    node.addEventListener("did-navigate-in-page", invalidatePage);
    return () => {
      node.removeEventListener("did-start-navigation", invalidatePage);
      node.removeEventListener("did-navigate-in-page", invalidatePage);
      pageRevisionRef.current += 1;
      designModeRef.current = false;
      ++pickAttemptRef.current;
      cancelWaitRef.current?.();
      // On unmount the element is already detached and the guest gone; on a URL change it is still live.
      runGuestScript(node, DESIGN_CANCEL_SCRIPT);
    };
  }, [url, useWebview]);

  useEffect(() => {
    if (!active) exitDesignMode();
  }, [active]);

  useEffect(() => {
    if (!pendingSelection || !designMode || sending) return undefined;
    let cancelled = false;
    let timer;
    const position = async () => {
      const guest = frameRef.current;
      try {
        const rect = await guest?.executeJavaScript?.(designSelectionRectScript(pendingSelection));
        if (cancelled) return;
        const stage = stageRef.current;
        const bubble = bubbleRef.current;
        if (rect && stage && bubble && guest) {
          // Guest rects are relative to the page viewport, which the phone preview insets inside the stage.
          const frameBox = guest.getBoundingClientRect();
          const stageBox = stage.getBoundingClientRect();
          const stageRect = { ...rect, x: rect.x + frameBox.left - stageBox.left, y: rect.y + frameBox.top - stageBox.top };
          const next = designCommentPosition(stageRect, { width: stage.clientWidth, height: stage.clientHeight }, { height: bubble.offsetHeight });
          setCommentPosition((previous) => previous?.left === next.left && previous?.top === next.top && previous?.width === next.width ? previous : next);
        }
      } catch { /* Navigation clears the selection separately. */ }
      if (!cancelled) timer = setTimeout(position, 120);
    };
    position();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [pendingSelection, designMode, sending]);

  const zoomLabel = url && useWebview ? browserZoomLabel(zoomFactor) : "";
  const permissionPrompt = prompts.find((prompt) => prompt.kind === "permission");
  const signInPrompt = prompts.find((prompt) => prompt.kind === "auth");
  const downloadPrompt = prompts.find((prompt) => prompt.kind === "download");
  const searchLabel = CODE_BROWSER_SEARCH_ENGINES.find((engine) => engine.value === normalizeCodeBrowserSearchEngine(searchEngine)).label;
  const navHistoryItems = navHistoryMenu ? navHistoryMenu.entries.map((entry) => ({
    id: `${navHistoryMenu.direction}:${entry.offset}`,
    label: entry.title || entry.url,
    icon: Globe,
    onSelect: () => {
      setNavHistoryMenu(null);
      window.outpost?.browserNavGo?.({ webContentsId: guestTabId, offset: entry.offset })?.catch?.(() => {});
    },
  })) : [];
  const contextItems = contextMenu ? browserContextMenuEntries(contextMenu.params, { canBack, canForward, searchLabel }).map((entry) => ({
    ...entry,
    icon: CONTEXT_MENU_ICONS[entry.action] || CursorText,
    onSelect: () => runContextAction(entry, contextMenu.params),
  })) : [];
  const sendTotal = queuedComments.length + (pendingSelection && (commentDraft.trim() || commentImages.length) && editingIndex === null ? 1 : 0);
  const commentNumber = editingIndex === null ? queuedComments.length + 1 : editingIndex + 1;

  return (
    <section className="code-browser" aria-label="Browser" onKeyDown={onPanelKeyDown}>
      <header className="code-browser__bar">
        <span className="code-browser__bar-side is-start">
          <button
            type="button"
            className="icon-button"
            onClick={() => { if (suppressNavClickRef.current) { suppressNavClickRef.current = false; return; } goBack(); }}
            onPointerDown={(event) => { if (canBack) startNavHold("back", event); }}
            onPointerUp={cancelNavHold}
            onPointerLeave={cancelNavHold}
            onContextMenu={(event) => { if (!canBack || !useWebview) return; event.preventDefault(); void openNavHistoryMenu("back", event.currentTarget); }}
            disabled={!canBack}
            aria-label="Back"
            title="Back (right-click or hold for history)"
          ><ArrowLeft size={16} /></button>
          <button
            type="button"
            className="icon-button"
            onClick={() => { if (suppressNavClickRef.current) { suppressNavClickRef.current = false; return; } goForward(); }}
            onPointerDown={(event) => { if (canForward) startNavHold("forward", event); }}
            onPointerUp={cancelNavHold}
            onPointerLeave={cancelNavHold}
            onContextMenu={(event) => { if (!canForward || !useWebview) return; event.preventDefault(); void openNavHistoryMenu("forward", event.currentTarget); }}
            disabled={!canForward}
            aria-label="Forward"
            title="Forward (right-click or hold for history)"
          ><ArrowRight size={16} /></button>
          {loading && useWebview && url
            ? <button type="button" className="icon-button" onClick={stop} aria-label="Stop loading" title="Stop loading"><X size={16} /></button>
            : <button type="button" className="icon-button" onClick={() => reload()} disabled={!url} aria-label="Reload" title="Reload (⌘R)"><ArrowClockwise size={16} /></button>}
        </span>
        <form className="code-browser__address" onSubmit={submit}>
          {/* At rest a loaded page shows its host in bold and the page's title (as Envoy does); focus brings back the full URL.
              Clicking in shows recent pages attached under the field, like Chrome's omnibox; typing filters them. */}
          <div className={`code-browser__field${siteUrl ? " has-site" : ""}${simplified ? " is-simplified" : ""}${historyVisible ? " is-suggesting" : ""}${zoomLabel ? " has-zoom" : ""}`}>
          {siteUrl && <BrowserSiteInfo url={siteUrl} partition="" onOpenExternal={onOpenExternal} />}
          {simplified && (
            <span className="code-browser__host" aria-hidden="true">
              <b>{codeBrowserHostLabel(siteUrl)}</b>
              {restTitle && restTitle !== codeBrowserHostLabel(siteUrl) ? <><i /><span>{restTitle}</span></> : null}
            </span>
          )}
          <Input
            ref={inputRef}
            className="code-browser__url"
            kind="short"
            value={draft}
            onChange={changeDraft}
            // A blank tab opens its history as soon as the field takes focus; a loaded page waits for a click.
            // Clicking into a loaded page's address selects all of it; the mouseup that follows must not undo that.
            onFocus={(event) => { setAddressFocused(true); if (url) { event.target.select(); selectOnFocusRef.current = true; } else setHistoryOpen(true); }}
            // WebKit puts the caret where the click landed after the focus handler ran, which drops the selection, so it is made again
            // here. A click that dragged out a selection of its own keeps it.
            onMouseUp={(event) => { if (selectOnFocusRef.current) event.preventDefault(); if (selectOnFocusRef.current && event.currentTarget.selectionStart === event.currentTarget.selectionEnd) event.currentTarget.select(); selectOnFocusRef.current = false; }}
            onClick={() => setHistoryOpen(true)}
            onBlur={() => { setAddressFocused(false); closeHistory(); }}
            onKeyDown={onAddressKeyDown}
            placeholder="Enter a URL"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            role="combobox"
            aria-label="Address"
            aria-autocomplete="list"
            aria-expanded={historyVisible}
            aria-controls={historyId}
            aria-activedescendant={historyVisible && historyIndex >= 0 ? `${historyId}-${historyIndex}` : undefined}
          />
          <span className="code-browser__field-actions">
            {zoomLabel ? (
              <button
                type="button"
                className="code-browser__zoom"
                onMouseDown={(event) => event.preventDefault()}
                onClick={resetZoom}
                aria-label={`Zoom ${zoomLabel}, reset to 100%`}
                title="Reset to 100% (⌘0)"
              >{zoomLabel}</button>
            ) : null}
            <button
              type="button"
              className="code-browser__history-toggle"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => url && onOpenExternal?.(url)}
              disabled={!url}
              aria-label="Open in default browser"
              title="Open in default browser"
            ><ArrowSquareOut size={16} /></button>
          </span>
          <MotionPresence exitToken="--dropdown-close-dur">{historyVisible && (
            <PopupSurface className="code-browser__history" id={historyId} role="listbox" aria-label="History" onRequestClose={closeHistory}>
              {historyEntries.map((entry, index) => (
                <button
                  type="button"
                  key={entry.href}
                  id={`${historyId}-${index}`}
                  role="option"
                  aria-selected={index === historyIndex}
                  className={`code-browser__history-item${index === historyIndex ? " is-active" : ""}`}
                  title={entry.href}
                  tabIndex={-1}
                  onMouseDown={(event) => event.preventDefault()}
                  // Movement, not hover: a pointer resting where the list appears must not steal Enter from the typed address.
                  onMouseMove={() => { if (historyIndex !== index) setHistoryIndex(index); }}
                  onClick={() => pickHistory(entry)}
                >
                  <span className="code-browser__history-icon"><Globe size={16} aria-hidden="true" /></span>
                  {/* One line like Chrome's omnibox and Envoy: host – path, with the typed text bolded where it matches. */}
                  <span className="code-browser__history-text">
                    <span className="code-browser__history-host"><MarkedText text={entry.host} query={historyQuery} /></span>
                    {entry.path ? <>
                      <span className="code-browser__history-dash"> – </span>
                      <span className="code-browser__history-path"><MarkedText text={entry.path} query={historyQuery} /></span>
                    </> : null}
                  </span>
                </button>
              ))}
            </PopupSurface>
          )}</MotionPresence>
          </div>
          <button type="submit" className="code-browser__go">Go</button>
        </form>
        <span className="code-browser__bar-side is-end">
        <button
          type="button"
          className={`icon-button code-browser__desktop${designMode ? " is-active" : ""}`}
          onClick={toggleDesignMode}
          disabled={!url || !useWebview || sending}
          aria-label="Annotate this page"
          aria-pressed={designMode}
          title={useWebview ? "Annotate this page (⌘⇧C)" : "Annotations are available in Outpost desktop"}
        >
          <CursorClick size={16} />
          <span className="workspace-header__action-label">Annotate this page</span>
        </button>
        <button
          type="button"
          className={`icon-button code-browser__desktop${mobileView ? " is-active" : ""}`}
          onClick={toggleMobileView}
          disabled={!url || sending}
          aria-label="Mobile view"
          aria-pressed={mobileView}
        >
          <DeviceMobile size={16} />
          <span className="workspace-header__action-label">Mobile view</span>
        </button>
        {useWebview && <BrowserDownloads active={active} />}
        {useWebview && <BrowserExtensionsMenu tabId={url ? guestTabId : 0} pageUrl={url ? pageUrl : ""} disabled={sending} onManage={onManageExtensions} />}
        </span>
      </header>
      {needsYouBar && <BrowserNeedsYouBar key={needsYou.id} needsYou={needsYou} />}
      <div ref={stageRef} data-keep-awake={designMode && (pendingSelection || queuedComments.length) ? "" : undefined} className={`code-browser__stage${url ? "" : " is-empty"}${loading ? " is-loading" : ""}${designMode && url ? " is-designing" : ""}${mobileView && url ? " is-mobile" : ""}`}>
        {designMode && url && (
          <div className="code-browser__annotate" role="toolbar" aria-label="Annotating page">
            <span className="code-browser__annotate-title"><CursorClick size={14} /> Commenting</span>
            {queuedComments.length > 0 && (
              <button type="button" className="code-browser__comment-button" aria-expanded={reviewOpen} onClick={() => setReviewOpen(!reviewOpen)}>
                <ChatCircle size={14} /> {queuedComments.length} {queuedComments.length === 1 ? "comment" : "comments"}
              </button>
            )}
            {!pendingSelection && queuedComments.length > 0 && (
              <button type="button" className="code-browser__comment-button is-primary" onClick={sendComments} disabled={sending} aria-label={`Send ${sendTotal}`}>
                {sending ? "Sending…" : "Send"}<ArrowUp size={14} />
              </button>
            )}
            <button type="button" className="icon-button" onClick={exitDesignMode} aria-label="Stop inspecting" title="Exit annotation mode"><X size={16} /></button>
          </div>
        )}
        {designMode && reviewOpen && queuedComments.length > 0 && (
          <div className="code-browser__review">
            <div className="code-browser__review-header"><span>Comments</span><button type="button" className="icon-button" onClick={clearQueuedComments} disabled={sending} aria-label="Clear selected elements"><Trash size={14} /></button></div>
            <ul className="code-browser__queue" aria-label="Queued element comments">
              {queuedComments.map((item, index) => (
                <li key={`${item.selection.elementId}-${index}`} className="code-browser__queue-item">
                  <button type="button" className="code-browser__queue-edit" onClick={() => editQueuedComment(index)} disabled={sending} aria-label={`Edit comment ${index + 1}`}>
                    <span className="code-browser__queue-index">{index + 1}</span><span>{item.comment}</span>
                  </button>
                  <button type="button" className="icon-button" onClick={() => removeQueuedComment(index)} disabled={sending} aria-label={`Remove element ${index + 1}`}><X size={14} /></button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {url ? <div className="code-browser__viewport">{showAgentScreen ? (
          <AgentScreen tabId={agentTabId} engaged={Boolean(agentRunId)} runClass={agentRun.className} label={agentRun.label} onPageChange={(next) => { if (next && next !== url) onUrlChange?.(next); }} />
        ) : createElement(useWebview ? "webview" : "iframe", {
          ref: frameRef,
          src: url,
          className: "code-browser__frame",
          title: "Browser",
          ...(useWebview
            // allowpopups lets window.open and target="_blank" reach the main process, which opens
            // them as pane tabs. Without it Electron drops them silently, and one-click sign-in buttons do nothing.
            ? { partition: "persist:orbit-code-browser", allowpopups: "" }
            : { sandbox: "allow-scripts allow-forms allow-same-origin allow-popups allow-downloads", referrerPolicy: "no-referrer", onLoad: () => setLoading(false) }),
        })}{useWebview && <AgentCursor subscribe={guestPointer} engaged={Boolean(agentRunId)} runClass={agentRun.className} label={agentRun.label} />}
          <AgentUseVeil state={agentState} runClass={agentRun.className} />
          {needsYouBar ? null : <AgentUsePill state={agentState} runClass={agentRun.className} label={agentRun.label} onTakeOver={() => onStopAgent?.(agentRunId)} onDone={onAgentDone} />}
        </div> : (
          <div className="code-browser__empty">
            <Globe size={28} aria-hidden="true" />
            <strong>Preview a site</strong>
            <p>Enter a URL to open it beside the chat.</p>
            <BrowserLocalServers codebase={codebase} active={active} onOpen={(next) => { setDraft(next); onUrlChange?.(next); }} />
          </div>
        )}
        {url && useWebview && loadError && (
          <BrowserLoadErrorPage error={loadError} onRetry={() => reload()}>
            {loadError.local ? <BrowserLocalServers codebase={codebase} active={active} onOpen={(next) => { setLoadError(null); setDraft(next); openAddress(next); }} /> : null}
          </BrowserLoadErrorPage>
        )}
        {url && find.open && (
          <BrowserFindBar query={find.query} result={find.result} focusToken={find.token} onQueryChange={changeFindQuery} onStep={stepFind} onClose={closeFind} />
        )}
        {url && permissionPrompt && <BrowserPermissionPrompt key={permissionPrompt.id} prompt={permissionPrompt} onAnswer={answerPrompt} />}
        {url && !permissionPrompt && downloadPrompt && <BrowserDownloadPrompt key={downloadPrompt.id} prompt={downloadPrompt} onAnswer={answerPrompt} />}
        {url && signInPrompt && <BrowserSignInPrompt key={signInPrompt.id} prompt={signInPrompt} onAnswer={answerPrompt} />}
        <ContextMenu label="Page menu" point={contextMenu?.point || null} items={contextItems} onRequestClose={() => setContextMenu(null)} />
        <ContextMenu label="Tab history" point={navHistoryMenu && navHistoryItems.length ? navHistoryMenu.point : null} items={navHistoryItems} onRequestClose={() => setNavHistoryMenu(null)} />
        {designMode && url && designError && (
          <p className="code-browser__picker-hint is-floating" role="alert">
            {designError}{" "}
            <button type="button" disabled={sending} className="code-browser__comment-button" onClick={pendingSelection || queuedComments.length ? sendComments : armElementPicker}>
              Retry
            </button>
          </p>
        )}
        {designMode && pendingSelection && (
          <BrowserComment key={pendingSelection.handle || pendingSelection.selector}
            images={commentImages} setImages={setCommentImages}
            bubbleRef={bubbleRef} commentRef={commentRef} commentPosition={commentPosition}
            commentNumber={commentNumber} cancelComment={cancelComment} sending={sending}
            commentDraft={commentDraft} setCommentDraft={setCommentDraft} onCommentKeyDown={onCommentKeyDown}
            queueComment={queueComment} editingIndex={editingIndex} sendComments={sendComments}
            queuedCount={queuedComments.length} sendTotal={sendTotal}
          />
        )}
      </div>
    </section>
  );
}

/** A slim bar across the top of a page while Outpost waits on a question about it. Not a modal: the page stays usable underneath. */
function BrowserNeedsYouBar({ needsYou }) {
  return (
    <div className="browser-needs-you" role="status">
      <DomeMark small className="browser-needs-you__mark" />
      <span className="browser-needs-you__text" title={needsYou.question}>{needsYou.question}</span>
      <button type="button" className="browser-needs-you__secondary" onClick={needsYou.onAnswerInChat}>Answer in chat</button>
      <button type="button" className="browser-needs-you__primary" onClick={needsYou.onAction}>{needsYou.action}</button>
    </div>
  );
}
