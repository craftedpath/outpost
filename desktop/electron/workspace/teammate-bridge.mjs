import { randomBytes } from "node:crypto";
import { createServer } from "node:http";

function readJson(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch (error) {
        reject(new Error("The workspace tool request was not valid JSON."));
      }
    });
    request.on("error", reject);
  });
}

export async function createTeammateWorkspaceBridge({ runtime }) {
  if (!runtime?.executeTool) throw new Error("A workspace tool runtime is required.");
  const token = randomBytes(24).toString("hex");
  const server = createServer(async (request, response) => {
    if (request.headers.authorization !== `Bearer ${token}`) {
      response.writeHead(401).end();
      return;
    }
    if (request.method === "POST" && request.url === "/tool") {
      try {
        const body = await readJson(request);
        const result = await runtime.executeTool(body.name, body.arguments || {});
        response.writeHead(200, { "Content-Type": "application/json; charset=utf-8", Connection: "close" }).end(JSON.stringify(result));
      } catch (error) {
        response.writeHead(400, { "Content-Type": "application/json; charset=utf-8", Connection: "close" }).end(JSON.stringify({ error: error.message }));
      }
      return;
    }
    response.writeHead(404).end();
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  return {
    url: `http://127.0.0.1:${address.port}`,
    token,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
