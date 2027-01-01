// One local SDK process per turn. The host keeps the project cwd and all tool execution.
export async function runLocalGrok(input, { sdk, signal, emit, setRun }) {
  const { Agent, JsonlLocalAgentStore } = sdk;
  const { apiKey, cwd, storePath, previous, model, instructions, server, images } = input;
  const store = new JsonlLocalAgentStore(storePath);
  const options = {
    apiKey, model, tools: ["mcp"], systemPrompt: { append: instructions },
    local: {
      cwd, store, settingSources: [], loadParentRules: false,
      onToolApproval: async call => call.kind === "mcp" && call.serverName === "outpost"
        ? { kind: "approved" } : { kind: "rejected", reason: "Use Outpost tools." },
    },
  };
  signal.throwIfAborted();
  let agent;
  if (previous) {
    try {
      agent = await Agent.resume(previous, options);
    } catch (error) {
      if (error.code !== "agent_not_found") throw error;
    }
  }
  const resumed = Boolean(agent);
  agent ??= await Agent.create(options);
  try {
    signal.throwIfAborted();
    emit({ type: "opened", id: agent.agentId });
    const run = await agent.send({ text: resumed ? input.prompt : input.contextPrompt, images }, {
      signal, model, mcpServers: { outpost: server },
      onDelta({ update }) {
        if (update.type === "text-delta") emit({ type: "text", text: update.text });
        if (update.type === "tool-call-started") emit({ type: "boundary" });
      },
    });
    setRun(run);
    const result = await run.wait();
    if (result.status !== "finished") throw new Error(result.error?.message || "Grok Build " + result.status);
    return result.result;
  } finally {
    setRun(null);
    agent.close();
  }
}

if (process.send && process.env.OUTPOST_GROK_WORKER === "1") {
  const controller = new AbortController();
  let run;
  const emit = message => process.send?.(message);
  process.on("disconnect", () => controller.abort());
  process.on("message", async message => {
    if (message.type === "cancel") return controller.abort();
    if (message.type === "steer") {
      try {
        const ack = await run?.steer?.(message.text);
        emit({ type: "ack", id: message.id, accepted: ack === "complete_delivered" || ack?.outcome === "queued" });
      } catch {
        emit({ type: "ack", id: message.id, accepted: false });
      }
      return;
    }
    if (message.type !== "start") return;
    try {
      const result = await runLocalGrok(message.input, {
        sdk: await import("@cursor/sdk"), signal: controller.signal, emit,
        setRun(value) { run = value; },
      });
      emit({ type: "finished", result });
    } catch (error) {
      const detail = String(error.message || "Grok Build failed.").replaceAll(message.input.apiKey, "[redacted]")
        .replaceAll(message.input.server.headers.Authorization, "[redacted]");
      emit({ type: "failed", detail });
    }
  });
}
