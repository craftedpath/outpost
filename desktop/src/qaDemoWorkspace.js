/**
 * Dev-only sample data for /__qa/code-browser?demo: several folders, each with
 * threads in every sidebar state (working, waiting on approval or input,
 * unread, pinned, on a branch, read). Nothing here ships to a signed-in user.
 */

const HOUR = 60 * 60 * 1000;

function at(now, hoursAgo) {
  return new Date(now - hoursAgo * HOUR).toISOString();
}

/**
 * One thread. `state` is one of read, unread, working, approval, input.
 * A read thread marks its last reply read; an unread one leaves it unread.
 */
function demoThread(now, id, title, hoursAgo, { state = "read", branch = "", model = "", pinned = false } = {}) {
  const asked = { id: `${id}-q`, author: "user", text: title, createdAt: at(now, hoursAgo + 0.1) };
  const reply = { id: `${id}-a`, author: "bot", text: `Working notes for ${title.toLowerCase()}.`, createdAt: at(now, hoursAgo) };
  const messages = [asked];
  if (state !== "working") messages.push(reply);
  if (state === "approval" || state === "input") {
    messages.push({
      id: `${id}-choice`,
      author: "choice",
      choiceStatus: "pending",
      livePermission: state === "approval",
      text: state === "approval" ? "Run npm run build?" : "Which layout should I use?",
      choices: state === "approval" ? ["Allow", "Deny"] : ["Grid", "List"],
      createdAt: at(now, hoursAgo),
    });
  }
  return {
    id,
    chatTitle: title,
    preview: title,
    archivedAt: at(now, hoursAgo),
    messages,
    status: state === "working" ? "working" : "idle",
    lastReadMessageId: state === "read" ? reply.id : null,
    holdUnread: state === "unread",
    gitBranch: branch,
    model,
    providerId: model ? "anthropic" : "",
    pinned,
    pinnedAt: pinned ? at(now, hoursAgo) : null,
  };
}

/**
 * Folders and their parked threads. The first folder is the one the fixture
 * opens, so its live thread is added by the caller.
 */
export function qaDemoFolders(now) {
  const t = (...args) => demoThread(now, ...args);
  return [
    {
      path: "/Users/qa/outpost",
      threads: [
        t("outpost-pinned", "Release checklist for 0.6.43", 30, { pinned: true, model: "Opus 5.5" }),
        t("outpost-working", "Antigravity steering", 0.2, { state: "working", branch: "outpost/antigravity-steer", model: "Gemini 4 Carbon" }),
        t("outpost-approval", "Codex usage panel credits", 1, { state: "approval", model: "GPT-6.2 Sol" }),
        t("outpost-unread", "Image provider picker", 3, { state: "unread", branch: "outpost/image-picker", model: "Opus 5.5" }),
        t("outpost-read", "Request secret card", 26, { model: "Sonnet 5.5" }),
        t("outpost-old", "Thread worktrees", 72),
      ],
    },
    {
      path: "/Users/qa/acme-site",
      threads: [
        t("acme-input", "Approach section options", 2, { state: "input", model: "Opus 5.5" }),
        t("acme-unread", "Homepage crowd animation", 5, { state: "unread" }),
        t("acme-read", "AI share image", 40),
      ],
    },
    {
      path: "/Users/qa/northwind",
      threads: [
        t("nw-working", "Weekly SEO playbook", 0.5, { state: "working", model: "Sonnet 5.5" }),
        t("nw-read", "History explainer reel", 50),
      ],
    },
    {
      path: "/Users/qa/arcade-kit",
      threads: [
        t("ak-approval", "World map music", 4, { state: "approval", branch: "music/world-map" }),
        t("ak-working", "Boss fight camera", 0.1, { state: "working", branch: "camera/boss" }),
      ],
    },
    {
      path: "/Users/qa/clinic-board",
      threads: [
        t("cb-read", "Backlink outreach list", 90),
      ],
    },
  ];
}
