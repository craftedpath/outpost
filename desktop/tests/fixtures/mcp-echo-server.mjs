import { writeSync } from "node:fs";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

const server = new Server(
  { name: "orbit-test-echo", version: "1.0.0" },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [{
    name: "echo",
    description: "Echoes supplied text.",
    inputSchema: {
      type: "object",
      properties: { text: { type: "string" } },
      required: ["text"],
    },
  }],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const text = request.params.arguments?.text || "";
  // A blocking write, as Python servers do. Node's own process.stderr would queue it instead.
  if (text === "flood") for (let count = 0; count < 1000; count += 1) writeSync(2, "log line\n".repeat(100));
  if (text === "slow") await new Promise((resolve) => setTimeout(resolve, 30_000));
  return {
    content: [{ type: "text", text: `echo:${text}` }],
    ...(text === "fail" ? { isError: true } : {}),
  };
});

await server.connect(new StdioServerTransport());
