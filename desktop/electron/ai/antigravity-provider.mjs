import { constants } from "node:fs";
import { access, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { ANTIGRAVITY_PROVIDER, isAntigravityProvider } from "./provider-registry.mjs";
import { runAntigravityLogin, withAntigravityAcp } from "./antigravity-acp.mjs";

export function antigravityHome(userDataPath) {
  return join(userDataPath, "antigravity-cli");
}

export async function resolveAntigravityExecutable(env = process.env, managedPath) {
  const binaryName = process.platform === "win32" ? "agy.exe" : "agy";
  const candidates = env.ORBIT_AGY_PATH ? [env.ORBIT_AGY_PATH] : [
    ...(managedPath ? [managedPath] : []),
    ...(env.PATH || "").split(delimiter).filter(Boolean).map((directory) => join(directory, binaryName)),
    join(homedir(), ".local", "bin", binaryName),
    join(homedir(), ".antigravity", "bin", binaryName),
    "/opt/homebrew/bin/agy",
    "/usr/local/bin/agy",
  ];
  for (const path of candidates) {
    if (!isAbsolute(path)) continue;
    if (await access(path, constants.X_OK).then(() => stat(path)).then((entry) => entry.isFile(), () => false)) return path;
  }
  return "";
}

export async function antigravityProcessOptions({ executable, userDataPath }) {
  if (!executable) throw new Error("Install the Antigravity CLI, then try again.");
  const home = antigravityHome(userDataPath);
  const config = join(home, ".gemini", "antigravity-cli");
  const cwd = join(home, "workspace");
  await Promise.all([mkdir(config, { recursive: true, mode: 0o700 }), mkdir(cwd, { recursive: true, mode: 0o700 })]);
  const settingsPath = join(config, "settings.json");
  // Antigravity runs outside the user's project, with Outpost serving files, shell,
  // browser, and workspace tools through a permission-checked MCP connection.
  const settings = JSON.stringify({
    auth: { type: "oauth-personal" },
    toolPermission: "strict",
    allowNonWorkspaceAccess: false,
    permissions: { allow: ["mcp(orbit/*)"], deny: ["read_file(*)", "write_file(*)", "command(*)", "unsandboxed(*)", "read_url(*)", "execute_url(*)"] },
  });
  if (await readFile(settingsPath, "utf8").catch(() => "") !== settings) {
    const temporaryPath = join(config, `settings.${randomUUID()}.tmp`);
    await writeFile(temporaryPath, settings, { mode: 0o600 });
    await rename(temporaryPath, settingsPath);
  }
  const forwarded = Object.fromEntries(
    ["PATH", "LANG", "LC_ALL", "TMPDIR", "SystemRoot"].filter((key) => process.env[key]).map((key) => [key, process.env[key]]),
  );
  const env = { ...forwarded, HOME: home, USERPROFILE: home };
  // AGY's SSH mode selects its file token store before it opens macOS Keychain.
  // Use it for every ACP child so sign-in, refresh, and sign-out share that store.
  if (process.platform === "darwin") env.SSH_CONNECTION = "outpost";
  return { executable, cwd, env };
}

export function antigravityModelConfig(options = []) {
  return options.find((option) => option.type === "select" && (option.category === "model" || option.id === "model"));
}

export function antigravityModels(session = {}, initialized = {}) {
  const config = antigravityModelConfig(session.configOptions);
  const options = config?.options?.flatMap((option) => option.options || [option]) || [];
  return options.filter((option) => typeof option.value === "string" && option.value && typeof option.name === "string").map((option) => ({
    value: option.value,
    label: option.name,
    description: option.description || "",
    isDefault: option.value === config.currentValue,
    supportsImageInput: initialized.agentCapabilities?.promptCapabilities?.image === true,
  }));
}

export async function antigravityAccount(options, {
  action, openExternal, onCodeRequest, signal, connect = withAntigravityAcp, login = runAntigravityLogin,
} = {}) {
  const processOptions = await antigravityProcessOptions(options);
  // AGY refuses ACP sign-in in the SSH mode Outpost uses, so sign in first through `agy acp --login`.
  if (action === "login") await login(processOptions, { signal, onAuthorizationUrl: openExternal, onCodeRequest });
  return connect(processOptions, async (client, initialized) => {
    const version = initialized.agentInfo?.version || "";
    if (!initialized.agentCapabilities?.mcpCapabilities?.http || !initialized.agentCapabilities?.sessionCapabilities?.resume || !initialized.agentCapabilities?._meta?.antigravity?.systemPrompt?.append) {
      throw new Error("Update Antigravity to a current version of the CLI, then try again.");
    }
    if (action === "logout") {
      await client.request("logout");
      return { installed: true, version, models: [] };
    }
    try {
      const session = await client.request("session/new", { cwd: processOptions.cwd, mcpServers: [] });
      await client.request("session/close", { sessionId: session.sessionId }, 2_000).catch(() => {});
      const models = antigravityModels(session, initialized);
      if (!models.length) throw new Error("Antigravity returned no models for this Google account.");
      return { installed: true, version, models };
    } catch (error) {
      if (error.code !== -32000 || !/authentication required/i.test(error.message)) throw error;
      if (action === "login") throw new Error("Google sign-in has not finished. Try signing in again.");
      return { installed: true, version, models: [] };
    }
  }, { signal });
}

export function antigravityProviderGroups(status = {}) {
  return status.models?.length ? [{ id: ANTIGRAVITY_PROVIDER.value, label: ANTIGRAVITY_PROVIDER.label, models: status.models }] : [];
}

export function withAntigravityStatus(status, account, selection = {}) {
  const { executable: _executable, models = [], ...summary } = account;
  const group = antigravityProviderGroups(account);
  const next = {
    ...status,
    antigravity: { ...summary, signedIn: models.length > 0 },
    providerGroups: [...(status.providerGroups || []), ...group],
    savedProviderIds: [...(status.savedProviderIds || []), ...group.map(({ id }) => id)],
  };
  if (!isAntigravityProvider(selection.providerId)) return next;
  const selectedGroup = group[0] || next.providerGroups.find(({ id, models }) => next.savedProviderIds.includes(id) && models.length);
  if (!selectedGroup) return { ...next, providerLabel: ANTIGRAVITY_PROVIDER.label, configured: false };
  const model = selectedGroup.models.find(({ value }) => value === selection.model)
    || selectedGroup.models.find(({ isDefault }) => isDefault) || selectedGroup.models[0];
  return {
    ...next,
    providerId: selectedGroup.id,
    providerLabel: selectedGroup.label,
    configured: true,
    model: model.value,
    modelLabel: model.label,
    models: selectedGroup.models,
    catalog: selectedGroup.models,
    source: selectedGroup.id,
  };
}
