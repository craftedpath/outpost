// Apart from codex-engine.mjs, which loads the whole Codex runner. The cloud service needs only this at launch.

/** What a ChatGPT access token says about its account and end date. */
export function tokenClaims(token) {
  try { return JSON.parse(Buffer.from(String(token).split(".")[1], "base64url").toString("utf8")); } catch { return {}; }
}

/**
 * What the machine signs in with. Codex reads the account and end date from
 * its token, so this carries both, but no signature: ChatGPT turns it down
 * unless E2B swaps in the real token on the way out.
 */
export function codexPlaceholder({ accessToken, chatgptAccountId, chatgptPlanType }) {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const claims = { exp: tokenClaims(accessToken).exp, "https://api.openai.com/auth": { chatgpt_account_id: chatgptAccountId, chatgpt_plan_type: chatgptPlanType } };
  return { accessToken: `${part({ alg: "RS256", typ: "JWT" })}.${part(claims)}.outpost-placeholder`, chatgptAccountId, chatgptPlanType };
}
