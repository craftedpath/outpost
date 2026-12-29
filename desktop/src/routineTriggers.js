/** How often the desktop asks Laravel for webhook and form events to run. */
export const TRIGGER_POLL_MS = 30000;

const SUMMARY_LIMIT = 1800;

/** Verification choices for a webhook trigger, in the order the editor lists them. */
export const TRIGGER_VERIFICATIONS = [
  { value: "orbit", label: "Outpost signature", secret: "generated" },
  { value: "github", label: "GitHub", secret: "generated" },
  { value: "nightwatch", label: "Laravel Nightwatch", secret: "provider" },
  { value: "slack", label: "Slack", secret: "provider" },
  { value: "stripe", label: "Stripe", secret: "provider" },
  { value: "url", label: "Private URL only", secret: "none" },
];

/** Slack messages that can start a routine, in the order the editor lists them. */
export const SLACK_TRIGGER_EVENT_OPTIONS = [
  { value: "mention", label: "Someone @mentions you" },
  { value: "direct_message", label: "You get a direct message" },
  { value: "channel_message", label: "Someone posts in a channel" },
];

/**
 * The small copy of a Slack trigger a routine keeps, so the Schedules page
 * can say what starts it before the account loads.
 */
export function slackTriggerSnapshot(trigger = {}) {
  return {
    id: trigger.id,
    source: "slack",
    slackWorkspace: trigger.slack?.workspace || "",
    slackEvent: trigger.slack?.event || "",
    slackChannels: (trigger.slack?.channels || []).map((channel) => channel.name).filter(Boolean),
  };
}

/**
 * The trigger IDs this desktop can run, and the routine for each. A routine
 * only claims events for its own trigger, so two Macs on one account split
 * the work by the routines each one holds.
 *
 * @param {{botId: string, routine: {trigger?: {id: string}}}[]} triggered from `collectTriggeredRoutines`
 */
export function triggerRoutineIndex(triggered = []) {
  const index = new Map();
  for (const item of triggered) {
    const id = item?.routine?.trigger?.id;
    if (id && !index.has(id)) index.set(id, item);
  }
  return index;
}

/**
 * What Laravel records about a finished run: a short summary and the first
 * pull request link, or failing that the first web link, in the report.
 */
export function triggerRunResult(text = "") {
  const value = String(text || "").trim();
  const links = value.match(/https?:\/\/[^\s)<>\]"'`]+/g) || [];
  const pullRequest = links.find((link) => /\/pull\/\d+|\/merge_requests\/\d+/.test(link));
  const url = (pullRequest || links[0] || "").replace(/[.,;:!?]+$/, "");
  return {
    ...(value ? { summary: value.length > SUMMARY_LIMIT ? `${value.slice(0, SUMMARY_LIMIT - 1)}…` : value } : {}),
    ...(url ? { url } : {}),
  };
}

/** Readable text for a failed trigger request; raw network errors say "fetch failed". */
export function triggerErrorMessage(error, fallback) {
  const message = String(error?.message || "").trim();
  if (!message || /^(?:fetch failed|failed to fetch|load failed|networkerror)/i.test(message)) {
    return "Outpost could not reach your account. Check that you are signed in and online, then try again.";
  }
  return message || fallback;
}

/**
 * Stand-in trigger API for the schedule editor sandbox (`?triggers=demo`), so
 * the webhook and form states can be reviewed without an account.
 */
export function createDemoRoutineTriggers({ now = () => Date.now(), delayMs = 0 } = {}) {
  const ago = (minutes) => new Date(now() - minutes * 60000).toISOString();
  const forms = [{ id: "form-intake", title: "Project Intake Form" }, { id: "form-support", title: "Support request" }];
  const slackWorkspaces = [{ id: "slack-acme", workspace: "Acme", status: "connected" }, { id: "slack-globex", workspace: "Globex", status: "connected" }];
  const triggers = new Map();
  const recentEvents = (source) => source === "form"
    ? [{ id: "ev-3", status: "completed", event: "form.submitted", received_at: ago(42), result: { summary: "Created a Todo for the Westbrook site refresh." } }]
    : source === "slack"
      ? [{ id: "ev-5", status: "completed", event: "slack.mention", received_at: ago(12), result: { summary: "Drafted a reply to Dana about the March invoice.", url: "https://acme.slack.com/archives/C0BILL/p1730131200000100" } }]
      : [
      { id: "ev-1", status: "completed", event: "issue.opened", received_at: ago(6), result: { summary: "Fixed the null invoice total and added a test.", url: "https://github.com/acme/app/pull/42" } },
      { id: "ev-2", status: "rejected", event: null, rejection: "Signature does not match.", received_at: ago(95) },
      { id: "ev-4", status: "ignored", event: "issue.resolved", rejection: "Not one of this trigger's events.", received_at: ago(180) },
    ];
  const slackChannels = ["billing", "eng-alerts", "general", "random", "sales", "support"].map((name, index) => ({ id: `C0DEMO${index}`, name }));
  let next = 1;
  return async function demoRoutineTriggers({ action, id, attributes = {}, slackWorkspace = "" } = {}) {
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
    if (action === "list") return { triggers: [...triggers.values()], forms, slack_workspaces: slackWorkspaces };
    if (action === "slack_channels") {
      if (!slackWorkspaces.some((workspace) => workspace.id === slackWorkspace)) throw new Error("Connect that Slack workspace from the Slack plugin in Outpost Plugins first.");
      return { channels: slackChannels };
    }
    if (action === "create") {
      const source = ["form", "slack"].includes(attributes.source) ? attributes.source : "webhook";
      const workspace = slackWorkspaces.find((item) => item.id === attributes.slack_workspace) || slackWorkspaces[0];
      const trigger = {
        id: `demo-trigger-${next++}`,
        source,
        verification: source === "webhook" ? attributes.verification || "orbit" : null,
        url: source === "webhook" ? "https://hooks.example.com/api/orbit/hooks/7KqZ2mVx9pLw4RtYb8NcJ3hGdFs6AeUo" : null,
        secret: source === "webhook" ? "whsec_demo4f8a1c9e2b7d6f3a0e5c8b1d4f7a2e9c6b3d0" : null,
        needs_secret: false,
        events: Array.isArray(attributes.events) ? attributes.events : [],
        form: source === "form" ? forms.find((form) => form.id === attributes.form_id) || null : null,
        slack: source === "slack"
          ? { connection_id: workspace.id, workspace: workspace.workspace, status: "connected", event: attributes.slack_event || "mention", channels: [], keywords: [] }
          : null,
      };
      triggers.set(trigger.id, trigger);
      return { trigger };
    }
    const trigger = triggers.get(id);
    if (!trigger) throw Object.assign(new Error("That trigger no longer exists."), { status: 404 });
    if (action === "get") return { trigger, recent_events: recentEvents(trigger.source) };
    if (action === "update") {
      const verification = attributes.verification || trigger.verification;
      const provider = ["slack", "stripe", "nightwatch"].includes(verification);
      if (trigger.source === "slack") {
        const event = attributes.slack_event || trigger.slack.event;
        trigger.slack = {
          ...trigger.slack,
          event,
          channels: event === "channel_message"
            ? (attributes.slack_channels || trigger.slack.channels.map((channel) => channel.id)).map((reference) => slackChannels.find((channel) => channel.id === reference || channel.name === String(reference).replace(/^#/, "")) || { id: String(reference), name: String(reference).replace(/^#/, "") })
            : [],
          ...("keywords" in attributes ? { keywords: attributes.keywords } : {}),
        };
        return { trigger };
      }
      Object.assign(trigger, {
        ...("events" in attributes ? { events: attributes.events } : {}),
        verification,
        secret: "secret" in attributes ? attributes.secret : provider ? null : trigger.secret,
        needs_secret: provider && !("secret" in attributes),
      });
      return { trigger };
    }
    if (action === "delete") {
      triggers.delete(id);
      return { deleted: true };
    }
    throw new Error(`Unknown routine trigger action “${action}”.`);
  };
}
