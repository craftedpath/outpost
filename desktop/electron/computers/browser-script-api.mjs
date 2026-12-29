/** Passed into the isolated browser-script renderer. Keep this function self-contained. */
export function createBrowserScriptApi(invoke, output = {}) {
  const checked = async (operation, input) => {
    const result = await invoke(operation, input);
    if (result.error) throw new Error(result.error);
    return result;
  };
  const tabs = new Map();
  // The latest read of each tab, shared by every handle to it, so a screenshot
  // viewed through one handle grounds coordinate input through another.
  const latestReads = new Map();
  // The latest known URL and title of each tab, refreshed by every read, action and listing.
  const pages = new Map();
  const remember = (id, state) => {
    if (!id || !state || typeof state !== "object") return;
    const page = pages.get(id) || {};
    if (typeof state.url === "string" && state.url) page.url = state.url;
    if (typeof state.title === "string") page.title = state.title;
    pages.set(id, page);
  };
  const getTab = (id) => {
    if (id && tabs.has(id)) return tabs.get(id);
    let selectedId = id;
    const resolveTab = async () => {
      if (!selectedId) {
        const state = await checked("tabs");
        const inThread = state.tabs?.filter((tab) => tab.currentThread);
        const candidates = inThread?.length ? inThread : state.tabs;
        if (candidates?.length !== 1)
          throw new Error(
            "Choose an explicit tab ID when more than one tab is open.",
          );
        selectedId = candidates[0].id;
        remember(selectedId, candidates[0]);
      }
      tabs.set(selectedId, tab);
      return selectedId;
    };
    const tabInvoke = async (operation, input = {}) => {
      const result = await checked(operation, { tabId: await resolveTab(), ...input });
      remember(selectedId, result);
      return result;
    };
    const inspect = async (options) => {
      const read = await tabInvoke("inspect", options);
      // Coordinate input only needs to know a screenshot exists, so its bytes are not kept here.
      latestReads.set(selectedId, { observationId: read.observationId, hasImage: Boolean(read.imageDataUrl) });
      return read;
    };
    const matcher = (value) => value instanceof RegExp ? { source: value.source, flags: value.flags } : value;
    const pointer = async (kind, options = {}) => {
      const observation = latestReads.get(await resolveTab());
      if (!observation?.hasImage)
        throw new Error(observation
          ? "The latest read of this tab has no screenshot. Call image(await tab.screenshot()) right before coordinate input; any later read or action replaces it."
          : "View a fresh screenshot with image(await tab.screenshot()) before coordinate input.");
      // Coordinate input needs a new screenshot next anyway, so skip the full page read and its tree.
      const result = await tabInvoke("act", { ...options, kind, observationId: observation.observationId, observe: false });
      latestReads.delete(selectedId);
      return result;
    };
    const act = async (action) => {
      const result = await tabInvoke("act", action);
      latestReads.delete(selectedId);
      return result;
    };
    const locator = (target) => {
      const waitFor = ({ state = "visible" } = {}) =>
        act({ kind: "wait", target, state });
      const perform = async (action) => {
        await waitFor();
        const observation = await inspect();
        return act({
          ...action,
          target,
          observationId: observation.observationId,
        });
      };
      const read = async (property) => (await tabInvoke("query", { target, property })).value;
      return {
        first: () => locator({ ...target, index: 0 }),
        nth: (index) => {
          if (!Number.isInteger(index) || index < 0) throw new Error("nth requires a nonnegative integer.");
          return locator({ ...target, index });
        },
        filter: ({ hasText } = {}) => locator({ ...target, hasText: matcher(hasText) }),
        count: () => read("count"),
        innerText: () => read("innerText"),
        inputValue: () => read("value"),
        isChecked: () => read("checked"),
        isVisible: () => read("visible"),
        click: () => perform({ kind: "click" }),
        dblclick: () => perform({ kind: "click", double: true }),
        fill: (text) => perform({ kind: "fill", text }),
        press: (key) => perform({ kind: "press", key }),
        selectOption: (option) =>
          perform({
            kind: "select",
            value:
              typeof option === "string"
                ? option
                : (option.value ?? option.label),
          }),
        check: () => perform({ kind: "check", checked: true }),
        uncheck: () => perform({ kind: "check", checked: false }),
        waitFor,
      };
    };
    const element = (index) => {
      if (!Number.isInteger(index) || index < 1)
        throw new Error("Element indexes are the positive numbers shown as [eN] in the latest page read.");
      return { ref: `e${index}` };
    };
    const optionalElement = (index) => (index == null ? {} : { target: element(index) });
    const indexed = (action) => act({ ...action, observe: false });
    const pageText = (state) =>
      [
        `Tab ${selectedId}: ${state.title || "Untitled"}`,
        `URL: ${state.url || ""}`,
        state.dialog ? `Open ${state.dialog.type} dialog: ${state.dialog.message}` : "",
        state.snapshot || "",
      ]
        .filter(Boolean)
        .join("\n");
    const readModes = ["state", "screenshot", "both"];
    const axGet = async (mode = "state", { disableDiffing = false } = {}) => {
      if (!readModes.includes(mode)) throw new Error("Read mode must be state, screenshot, or both.");
      if (mode === "screenshot") return inspect({ screenshot: true });
      // Only tab.ax reads move the diff baseline, so diffs cover changes since the agent's last read.
      return inspect({ diff: !disableDiffing, baseline: true, screenshot: mode === "both" });
    };
    const scrollDeltas = (direction, amount) => {
      const unit = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[direction];
      if (!unit) throw new Error("Scroll direction must be up, down, left, or right.");
      const steps = Number.isFinite(amount) && amount > 0 ? amount : 1;
      return { deltaX: unit[0] * 400 * steps, deltaY: unit[1] * 400 * steps };
    };
    const ax = {
      get: axGet,
      write: async (mode = "state", options = {}) => {
        const state = await axGet(mode, options);
        if (mode !== "screenshot") output.text?.(pageText(state));
        if (mode !== "state") output.image?.(state.imageDataUrl);
      },
      click: async (index) => indexed({ kind: "click", target: element(index) }),
      doubleClick: async (index) => indexed({ kind: "click", target: element(index), double: true }),
      hover: async (index) => indexed({ kind: "hover", target: element(index) }),
      setValue: async (index, value) => indexed({ kind: "fill", target: element(index), text: String(value ?? "") }),
      typeText: async (index, text) => indexed({ kind: "type", ...optionalElement(index), text: String(text ?? "") }),
      paste: async (index, text) => indexed({ kind: "type", ...optionalElement(index), text: String(text ?? "") }),
      pressKey: async (index, key) => indexed({ kind: "press", ...optionalElement(index), key }),
      select: async (index, value) => indexed({ kind: "select", target: element(index), value: String(value) }),
      check: async (index, checked = true) => indexed({ kind: "check", target: element(index), checked: Boolean(checked) }),
      selectText: async (index, text, { prefix = "", suffix = "", selectionType = "select" } = {}) =>
        indexed({ kind: "selectText", target: element(index), text, prefix, suffix, selectionType }),
      scroll: async (target, direction = "down", amount = 1) => {
        const deltas = scrollDeltas(direction, amount);
        if (Array.isArray(target)) return pointer("scroll", { x: target[0], y: target[1], ...deltas });
        return indexed({ kind: "scroll", target: element(target), ...deltas });
      },
    };
    const tab = {
      get id() {
        return selectedId;
      },
      /** The URL from the latest read, action or listing of this tab, not a copy taken when the handle was made. */
      get url() {
        return pages.get(selectedId)?.url;
      },
      get title() {
        return pages.get(selectedId)?.title;
      },
      inspect,
      ax,
      logs: (options = {}) => tabInvoke("logs", options),
      /** Switches the pane's phone preview (iPhone-sized viewport and Safari user agent) on or off, then reloads the page. */
      setMobile: async (mobile = true) => {
        const result = await tabInvoke("mobile", { mobile: Boolean(mobile) });
        latestReads.delete(selectedId);
        return result;
      },
      screenshot: async () => (await inspect({ screenshot: true })).imageDataUrl,
      /** Marks the next step in this tab's proof recording, started with browser_record_proof. */
      proofStep: (label) => tabInvoke("record_proof", { action: "step", label: String(label ?? "") }),
      cua: {
        click: (options) => pointer("click", options),
        move: (options) => pointer("hover", options),
        scroll: (options) => pointer("scroll", options),
        drag: (options) => pointer("drag", options),
        type: async (text) => { const state = await inspect(); return act({ kind: "type", text, observationId: state.observationId, observe: false }); },
        press: async (key) => { const state = await inspect(); return act({ kind: "press", key, observationId: state.observationId, observe: false }); },
      },
      act,
      batch: (options) => tabInvoke("batch", options),
      goto: (url) => act({ kind: "navigate", url }),
      reload: () => act({ kind: "reload" }),
      back: () => act({ kind: "back" }),
      forward: () => act({ kind: "forward" }),
      getByRole: (role, { name, exact = true } = {}) => locator({ role, name: matcher(name), exact }),
      // Labels match as case-insensitive substrings by default, as in Playwright; pass { exact: true } for a whole label.
      getByLabel: (label, { exact = false } = {}) => locator({ label: matcher(label), exact }),
      getByText: (text) => locator({ text: matcher(text) }),
      locator: (selector) => locator({ selector }),
      focus: () => tabInvoke("focus"),
      keepOpen: () => tabInvoke("keep_open"),
      close: async () => { const result = await tabInvoke("close"); tabs.delete(selectedId); latestReads.delete(selectedId); return result; },
    };
    if (id) tabs.set(id, tab);
    return tab;
  };
  return Object.freeze({
    tabs: async () => {
      const state = await checked("tabs");
      for (const tab of state.tabs || []) remember(tab.id, tab);
      return state;
    },
    group: (tabIds, group) => checked("group", { tabIds, group }),
    open: async (url, { newTab = false, group } = {}) => {
      const { url: openedUrl, title, ...opened } = await checked("open", { url, newTab, ...(group ? { group } : {}) });
      remember(opened.tabId, { url: openedUrl, title });
      return Object.assign(getTab(opened.tabId), opened);
    },
    getTab,
  });
}
