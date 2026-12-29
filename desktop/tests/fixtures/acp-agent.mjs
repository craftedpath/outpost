import { createInterface } from "node:readline";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const write = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
let model = "gemini-flash";
let mcp;
let firstPrompt;
let nativeReadPermission;
const configOptions = () => [{
  type: "select", category: "model", id: "model", currentValue: model,
  options: [{ value: "gemini-flash", name: "Gemini Flash" }, { value: "gemini-pro", name: "Gemini Pro" }],
}];
const initialize = {
  protocolVersion: 1, agentInfo: { version: "1.5.12" },
  authMethods: [{ id: "oauth-personal" }],
  agentCapabilities: {
    promptCapabilities: { image: true }, mcpCapabilities: { http: true }, sessionCapabilities: { resume: {} },
    _meta: { antigravity: { systemPrompt: { append: true } } },
  },
};

const handlers = {
  initialize: () => initialize,
  logout: () => ({}),
  "session/new": (params) => {
    mcp = params.mcpServers[0];
    return { sessionId: "native-session", configOptions: configOptions() };
  },
  "session/resume": (params) => {
    mcp = params.mcpServers[0];
    return { configOptions: configOptions() };
  },
  "session/set_config_option": ({ value }) => {
    model = value;
    return { configOptions: configOptions() };
  },
  "session/close": () => ({}),
  async "session/prompt"({ sessionId, prompt }) {
    const notice = (text) => write({
      method: "session/update",
      params: { sessionId, update: { sessionUpdate: "agent_message_chunk", messageId: "reply", content: { type: "text", text } } },
    });
    if (prompt[0].text === "Wait") await new Promise(() => {});
    if (prompt[0].text === "Start steering test") {
      const pending = new Promise((resolve) => { firstPrompt = resolve; });
      notice("Original work");
      return pending;
    }
    if (prompt[0].text === "First steer") {
      firstPrompt({ stopReason: "end_turn" });
      notice("First steer received");
      await new Promise(() => {});
    }
    if (prompt[0].text === "Second steer") {
      if (prompt[1]?.type !== "image") throw new Error("Expected an image on the steer");
      notice("Second steer received");
      return { stopReason: "end_turn" };
    }
    if (prompt[0].text === "Read after a native denial") {
      const decision = new Promise((resolve) => { nativeReadPermission = resolve; });
      write({
        id: "native-read-permission", method: "session/request_permission",
        params: {
          sessionId,
          toolCall: { toolCallId: "native-read", name: "read_file", kind: "read" },
          options: [
            { kind: "allow_once", optionId: "allow" },
            { kind: "reject_once", optionId: "reject" },
          ],
        },
      });
      const result = await decision;
      if (result?.outcome?.optionId !== "reject") throw new Error("Expected Outpost to reject the native read");
      return { stopReason: "end_turn" };
    }
    const client = new Client({ name: "agent", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(new URL(mcp.url), {
      requestInit: { headers: Object.fromEntries(mcp.headers.map(({ name, value }) => [name, value])) },
    }));
    try {
      const { tools } = await client.listTools();
      if (!tools.some(({ name }) => name === "write")) throw new Error("Missing Outpost file tools");
      const recoveringRead = prompt[0].text.startsWith("Continue the current request using mcp_outpost_read");
      if (prompt[0].text === "Read" || recoveringRead) {
        const result = await client.callTool({ name: "read", arguments: { path: "created.txt" } });
        if (recoveringRead && result.isError) return { stopReason: "end_turn" };
        if (result.isError) throw new Error("Outpost could not read the project file");
        notice(result.content[0].text);
        return { stopReason: "end_turn" };
      }
      const shell = prompt[0].text === "Shell";
      const result = await client.callTool(shell
        ? { name: "bash", arguments: { command: "printf approved > shell.txt" } }
        : { name: "write", arguments: { path: "created.txt", content: model } });
      notice(result.isError ? "Denied " : "Wrote ");
      notice(`${model}: ${prompt[0].text}`);
      return { stopReason: "end_turn" };
    } finally {
      await client.close();
    }
  },
};

createInterface({ input: process.stdin }).on("line", async (line) => {
  const { id, method, params, result } = JSON.parse(line);
  if (id === "native-read-permission" && !method) {
    nativeReadPermission(result);
    return;
  }
  if (id == null) return;
  try {
    write({ id, result: await handlers[method](params) });
  } catch (error) {
    write({ id, error: { code: -32603, message: error.message } });
  }
});
