/**
 * The chat card for an agent's request_secret call. The card asks for the
 * value, which goes straight to Outpost's local vault. The message and the relay
 * that continues the run hold only the secret's name, env var, and hosts,
 * never the value.
 */

function isPendingSecretRequest(message) {
  return message?.author === "secret-request" && message.secretStatus === "pending";
}

function cleanHosts(value) {
  return (Array.isArray(value) ? value : []).map((host) => String(host || "").trim()).filter(Boolean).slice(0, 12);
}

export function createSecretRequestMessage({
  id,
  name,
  env,
  hosts,
  reason,
  url,
  replacing = false,
  runId,
  requestedByBotId,
  hostConversationId,
  askingBotName,
} = {}) {
  return {
    id,
    author: "secret-request",
    text: String(reason || "").trim() || `Save the ${name} secret`,
    secretName: String(name || "").trim(),
    secretEnv: String(env || "").trim(),
    secretHosts: cleanHosts(hosts),
    secretUrl: /^https:\/\//i.test(String(url || "")) ? String(url) : "",
    replacing: Boolean(replacing),
    secretStatus: "pending",
    time: "Now",
    runId: runId || null,
    requestedByBotId: requestedByBotId || null,
    hostConversationId: hostConversationId || null,
    askingBotName: askingBotName || "",
  };
}

export function findPendingSecretRequest(messages = [], runId) {
  return (messages || []).find((message) => isPendingSecretRequest(message) && (!runId || message.runId === runId)) || null;
}

/** Adds the card unless one for the same secret is already waiting. */
export function appendSecretRequest(conversation, request, { id } = {}) {
  const name = String(request?.name || "").trim();
  if (!name) return conversation;
  if ((conversation.messages || []).some((message) => isPendingSecretRequest(message) && message.secretName === name)) return conversation;
  return {
    ...conversation,
    messages: [...(conversation.messages || []), createSecretRequestMessage({ id, ...request })],
  };
}

export function resolveSecretRequestMessage(message, status, saved = null) {
  const name = message.secretName || "the";
  if (status === "saved") {
    return {
      ...message,
      secretStatus: "saved",
      secretEnv: saved?.env || message.secretEnv,
      secretHosts: saved?.hosts || message.secretHosts,
      text: `Saved the ${name} secret`,
    };
  }
  return { ...message, secretStatus: "declined", text: `Declined the ${name} secret` };
}

export function applySecretRequestResolution(conversation, { messageId, status, saved = null }) {
  return {
    ...conversation,
    messages: (conversation.messages || []).map((message) => (message.id === messageId ? resolveSecretRequestMessage(message, status, saved) : message)),
  };
}

/** The hidden turn that continues the run. It names the env var and hosts, never the value. */
export function buildSecretRequestRelay({ messageId, name, saved = null, declined = false }) {
  const hosts = saved?.hosts?.length ? ` It may be sent to ${saved.hosts.join(", ")} with call_api_with_secret.` : " It has no allowed hosts, so use it through the environment variable.";
  return {
    id: `secret-outcome-${messageId}`,
    text: "",
    prompt: declined
      ? `The user declined to save the ${name} secret. Don't ask for it in chat or another way. Say what is blocked without it and continue with what you can do.`
      : `The user saved the ${name} secret in Outpost's vault. It is set as $${saved?.env} in every shell command from now on.${hosts} Continue the task. Never print or echo its value.`,
    time: "Now",
    mentions: [],
    internalRelay: true,
  };
}

export function withSecretRequestOutcome(conversation, relay) {
  if (!relay?.id) return conversation;
  if ((conversation.messageQueue || []).some((item) => item.id === relay.id)) return conversation;
  return {
    ...conversation,
    queuePaused: false,
    messageQueue: [relay, ...(conversation.messageQueue || [])],
  };
}

/** A stopped run's waiting cards close as declined, with no relay. */
export function dismissSecretRequestsForRun(conversation, runId) {
  if (!runId) return conversation;
  let changed = false;
  const messages = (conversation.messages || []).map((message) => {
    if (!isPendingSecretRequest(message) || message.runId !== runId) return message;
    changed = true;
    return resolveSecretRequestMessage(message, "declined");
  });
  return changed ? { ...conversation, messages } : conversation;
}

/** Fields on the card. The value field is a password input and starts empty. */
export function secretRequestFields(message = {}) {
  return [
    {
      name: "value",
      type: "password",
      label: `${message.secretName || "Secret"} value`,
      hint: "Stored encrypted on this Mac. Never shown in chat or sent to the model.",
      placeholder: "Paste the key",
    },
    {
      name: "env",
      label: "Environment variable",
      hint: "Set in every shell command an agent runs.",
      placeholder: "SERVICE_API_KEY",
      value: message.secretEnv || "",
    },
    {
      name: "hosts",
      label: "Allowed hosts",
      hint: "Outpost sends the key only to these hosts. Separate with commas.",
      placeholder: "api.example.com",
      value: (message.secretHosts || []).join(", "),
    },
  ];
}
