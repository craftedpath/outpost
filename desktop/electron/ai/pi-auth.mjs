const PROVIDER_ENV_KEYS = {
  fireworks: ["FIREWORKS_API_KEY"],
  openrouter: ["OPENROUTER_API_KEY"],
  openai: ["OPENAI_API_KEY"],
  anthropic: ["ANTHROPIC_API_KEY"],
  google: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
  meta: ["META_API_KEY", "MODEL_API_KEY", "META_MODEL_API_KEY"],
};

export function envApiKey(providerId, env = process.env) {
  const names = PROVIDER_ENV_KEYS[String(providerId || "").trim()] || [];
  for (const name of names) {
    const value = String(env?.[name] || "").trim();
    if (value) return value;
  }
  return "";
}

/**
 * Pi races a `manual_code` prompt against its loopback callback server and
 * aborts the prompt when the browser wins. Outpost has no paste-a-code field, so
 * that prompt stays pending until Pi aborts it; rejecting it cancels the
 * callback wait and fails the sign-in before the browser can finish. Pi only
 * aborts the prompt once the flow settles, so the sign-in's own signal must end
 * it too or a cancelled sign-in waits on this prompt forever.
 */
function waitForBrowserSignIn(signals) {
  return new Promise((_resolve, reject) => {
    const stop = () => reject(new Error("Sign-in did not finish. Try again."));
    const active = signals.filter(Boolean);
    if (active.some((signal) => signal.aborted)) stop();
    else active.forEach((signal) => signal.addEventListener("abort", stop, { once: true }));
  });
}

export function createPiAuthInteraction({
  openExternal = async () => {},
  onEvent = () => {},
  signal,
} = {}) {
  return {
    signal,
    async prompt(prompt) {
      if (prompt?.type === "manual_code") return waitForBrowserSignIn([prompt.signal, signal]);
      if (prompt?.type === "select") {
        const options = Array.isArray(prompt.options) ? prompt.options : [];
        const oauth = options.find((option) => /oauth|chatgpt|claude|google|sign in|browser/i.test(`${option.id} ${option.label}`));
        if (oauth?.id) return oauth.id;
        if (options[0]?.id) return options[0].id;
        throw new Error("No sign-in method is available for this provider.");
      }
      throw new Error("Enter an API key in Settings, or finish browser sign-in from the opened page.");
    },
    notify(event) {
      onEvent(event);
      if (event?.type === "auth_url" && event.url) {
        void Promise.resolve(openExternal(event.url)).catch(() => {});
      }
    },
  };
}
