/** Sample data for ?demo, so the panel can be reviewed in a plain browser tab. */

const now = Date.now();
const AGENT = "agent-outpost";
const FOLDER = "folder-site";

const places = [
  {
    id: AGENT,
    name: "Agent",
    kind: "agent",
    path: "",
    updatedAt: now,
    threads: [
      { key: `${AGENT}|live`, threadId: "live", title: "Compare plans on this pricing page", status: "working", unread: false, pinned: false, updatedAt: now, preview: "", lineage: "m1" },
      { key: `${AGENT}|t2`, threadId: "t2", title: "Draft reply to the venue", status: "approval", unread: false, pinned: false, updatedAt: now - 9 * 60000, preview: "", lineage: "m9" },
      { key: `${AGENT}|t3`, threadId: "t3", title: "Weekly Google Ads summary", status: "idle", unread: true, pinned: false, updatedAt: now - 2 * 3600000, preview: "", lineage: "m12" },
      { key: `${AGENT}|t4`, threadId: "t4", title: "Find a dentist near the office", status: "idle", unread: false, pinned: true, updatedAt: now - 26 * 3600000, preview: "", lineage: "m20" },
      { key: `${AGENT}|t5`, threadId: "t5", title: "Book flights for the March trip", status: "idle", unread: false, pinned: false, updatedAt: now - 30 * 3600000, preview: "", lineage: "m30", canMarkUnread: true },
      { key: `${AGENT}|t6`, threadId: "t6", title: "Compare standing desks under $600", status: "idle", unread: false, pinned: false, updatedAt: now - 50 * 3600000, preview: "", lineage: "m40", canMarkUnread: true },
    ],
    done: [
      { key: `${AGENT}|d1`, threadId: "d1", title: "Renew the domain for heydibs.app", updatedAt: now - 3 * 86400000 },
      { key: `${AGENT}|d2`, threadId: "d2", title: "Summarize the Slack thread on pricing", updatedAt: now - 4 * 86400000 },
    ],
  },
  {
    id: FOLDER, name: "Outpost", kind: "folder", path: "~/Herd/Outpost", updatedAt: now - 3600000,
    threads: [{ key: `${FOLDER}|f1`, threadId: "f1", title: "Fix the sidebar scroll jump", status: "working", unread: false, pinned: false, updatedAt: now - 60000, preview: "", lineage: "m50" }],
    done: [],
  },
  {
    id: "folder-envoy", name: "Envoy", kind: "folder", path: "~/Herd/Envoy", updatedAt: now - 7200000,
    threads: [{ key: "folder-envoy|e1", threadId: "e1", title: "Review the billing copy", status: "idle", unread: true, pinned: false, updatedAt: now - 7200000, preview: "", lineage: "m60" }],
    done: [],
  },
];

const catalog = {
  groups: [
    { id: "claude-code", label: "Claude Code", models: [{ value: "opus", label: "Opus 5.5" }, { value: "sonnet", label: "Sonnet 5.5" }] },
    { id: "openai-codex", label: "Codex", models: [{ value: "gpt-6.2-sol", label: "GPT-6.2 Sol" }] },
  ],
};

const working = {
  key: `${AGENT}|live`,
  placeId: AGENT,
  placeName: "Agent",
  placeKind: "agent",
  threadId: "live",
  title: "Compare plans on this pricing page",
  status: "working",
  running: true,
  model: { providerId: "claude-code", model: "opus", label: "Opus 5.5" },
  lineage: "m1",
  queued: [],
  queue: { count: 0, paused: false, locked: false },
  hasOlder: false,
  messages: [
    { id: "m1", at: now - 120000, kind: "user", text: "What's the cheapest plan here that includes SSO?", attachments: [], pending: false },
    {
      id: "m2",
      at: now - 110000,
      kind: "assistant",
      text: "",
      work: {
        state: "working",
        statusText: "Reading the comparison table",
        streaming: false,
        hasTools: true,
        groups: [
          { id: "g1", kind: "tools", summary: "Read the shared Chrome tab", count: 2, failed: false, items: [] },
          { id: "g2", kind: "tools", summary: "Opened the pricing FAQ", count: 1, failed: false, items: [] },
          { id: "g3", kind: "tools", summary: "Reading the comparison table", count: 1, failed: false, items: [] },
        ],
        images: [],
        error: "",
      },
    },
  ],
};

const finished = {
  ...working,
  key: `${AGENT}|t3`,
  threadId: "t3",
  title: "Weekly Google Ads summary",
  status: "idle",
  running: false,
  messages: [
    { id: "m12", at: now - 7300000, kind: "user", text: "Summarize last week's Google Ads for Acme.", attachments: [], pending: false },
    {
      id: "m13",
      at: now - 7200000,
      kind: "assistant",
      text: "Spend was **$1,842**, down 6% on the week before. Conversions held at 41, so cost per conversion fell to **$44.93**.\n\n- Phone calls drove 27 of the 41.\n- The *Arc Flash Training* group used a third of spend for 4 conversions.\n\nI'd move $15 a day from that group to *NFPA 70E Online*.",
      work: { state: "completed", statusText: "", streaming: false, hasTools: true, groups: [{ id: "g9", kind: "tools", summary: "Pulled campaign performance", count: 3, failed: false, items: [] }, { id: "g10", kind: "tools", summary: "Compared with the prior week", count: 1, failed: false, items: [] }], images: [], error: "" },
    },
  ],
};

const approval = {
  ...working,
  key: `${AGENT}|t2`,
  threadId: "t2",
  title: "Draft reply to the venue",
  status: "approval",
  messages: [
    { id: "m9", at: now - 600000, kind: "user", text: "Reply to the venue and confirm the 14th.", attachments: [], pending: false },
    { id: "m10", at: now - 590000, kind: "assistant", text: "", work: { state: "working", statusText: "", streaming: false, hasTools: true, groups: [{ id: "g5", kind: "tools", summary: "Drafted the email in Gmail", count: 1, failed: false, items: [] }], images: [], error: "" } },
    { id: "m11", at: now - 580000, kind: "prompt", question: "Send this email to events@harborhall.com?", detail: "Subject: Confirming the 14th", choices: ["Send it", "Not now"], allowCustom: true, permission: null, state: "pending", answer: "" },
  ],
};

const threads = { [working.key]: working, [finished.key]: finished, [approval.key]: approval };

export function installDemoChrome() {
  if (globalThis.chrome?.storage) return;
  const params = new URLSearchParams(location.search);
  const store = { includeTab: true, lastKey: params.get("demo") || `${AGENT}|live` };
  const listeners = { add() {}, remove() {}, addListener() {}, removeListener() {} };
  globalThis.chrome = {
    storage: {
      local: {
        get: async (keys) => Object.fromEntries([].concat(keys).map((key) => [key, store[key]])),
        set: async (values) => Object.assign(store, values),
        remove: async (key) => delete store[key],
      },
      onChanged: listeners,
    },
    tabs: {
      query: async () => [{ id: 1, url: "https://www.example-saas.com/pricing", title: "Pricing · Example", favIconUrl: "", active: true }],
      onActivated: listeners,
      onUpdated: listeners,
    },
    runtime: { sendMessage: async () => ({ ok: true }), connect: () => ({ onMessage: listeners }) },
    windows: { getCurrent: async () => ({ id: 1 }) },
  };
}

export function createDemoConnection({ onEvent, onState, onOpen }) {
  return {
    start() {
      onState({ state: "open" });
      onEvent({ event: "hello", clientId: "demo", browserUse: true });
      void onOpen();
    },
    reconnect() {},
    stop() {},
    async request(method, params = {}) {
      if (method === "places.subscribe") return { places, catalog };
      if (method === "thread.subscribe") {
        setTimeout(() => onEvent(threads[params.key] ? { event: "thread", key: params.key, snapshot: threads[params.key] } : { event: "thread", key: params.key, missing: true }), 30);
        return {};
      }
      return {};
    },
  };
}
