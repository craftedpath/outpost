import { createServer } from "node:http";
import { request as httpsRequest } from "node:https";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** Headers that describe one hop, so they are not passed along. */
const HOP_HEADERS = ["connection", "keep-alive", "proxy-connection", "transfer-encoding"];

/** Only opening or reloading a page may wake a paused machine. A page's own reconnect polling would keep it running for good. */
function opensPage(request) {
  const destination = request.headers["sec-fetch-dest"];
  return destination ? ["document", "iframe", "webview"].includes(destination) : /text\/html/.test(request.headers.accept || "");
}

/**
 * A local address for a server on a cloud machine. It adds the access header
 * E2B requires, so the preview is reachable from this Mac only.
 *
 * @param {(options: {wake: boolean}) => Promise<{host: string, headers: object} | null>} resolveTarget
 *   Where the port answers now, or null when the machine is asleep.
 */
export async function openPreview({ resolveTarget, localPort = 0, send = httpsRequest }) {
  const local = (request) => LOOPBACK.has(String(request.headers.host || "").replace(/:\d+$/, ""));
  const outgoing = (request, target) => {
    const headers = { ...request.headers, ...target.headers, host: target.host };
    return { host: target.host, port: 443, method: request.method, path: request.url, headers };
  };

  const server = createServer(async (request, response) => {
    if (!local(request)) return response.writeHead(403).end();
    const wake = opensPage(request);
    let target;
    try { target = await resolveTarget({ wake }); } catch (error) {
      return response.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" }).end(`The cloud machine did not answer. ${error.message}`);
    }
    if (!target) return response.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" }).end("The cloud machine is asleep. Reload the page to wake it.");
    const options = outgoing(request, target);
    for (const name of HOP_HEADERS) delete options.headers[name];
    const upstream = send(options, (answer) => {
      const headers = { ...answer.headers };
      for (const name of HOP_HEADERS) delete headers[name];
      response.writeHead(answer.statusCode, headers);
      answer.pipe(response);
    });
    upstream.on("error", (error) => {
      if (response.headersSent) return response.destroy();
      response.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" }).end(`The cloud machine did not answer. ${error.message}`);
    });
    response.on("close", () => upstream.destroy());
    request.pipe(upstream);
  });

  // Dev servers push updates over WebSockets.
  server.on("upgrade", async (request, socket, head) => {
    socket.on("error", () => {});
    const target = local(request) ? await resolveTarget({ wake: false }).catch(() => null) : null;
    if (!target) return socket.destroy();
    const upstream = send(outgoing(request, target));
    upstream.on("upgrade", (answer, remote, remoteHead) => {
      const lines = answer.rawHeaders.reduce((list, value, index) => (index % 2 ? list : [...list, `${value}: ${answer.rawHeaders[index + 1]}`]), []);
      socket.write(`HTTP/1.1 101 Switching Protocols\r\n${lines.join("\r\n")}\r\n\r\n`);
      if (remoteHead.length) socket.write(remoteHead);
      if (head.length) remote.write(head);
      remote.on("error", () => socket.destroy());
      remote.on("close", () => socket.destroy());
      socket.on("close", () => remote.destroy());
      remote.pipe(socket).pipe(remote);
    });
    upstream.on("response", () => socket.destroy());
    upstream.on("error", () => socket.destroy());
    upstream.end();
  });

  const listen = (port) => new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => { server.removeListener("error", reject); resolve(); });
  });
  await listen(localPort).catch(() => listen(0));
  return {
    port: server.address().port,
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}

/** The cloud version of `preview_server`: the same name, so the agent's instructions about previews still hold. */
export const CLOUD_PREVIEW_TOOL = {
  type: "function", name: "preview_server", title: "Cloud preview",
  description: "Get the address where the user can open a web server running on this cloud machine. First start the server yourself, detached so it outlives the turn, for example (nohup npm run dev -- --host 0.0.0.0 --port 5173 > /tmp/dev.log 2>&1 &). Then pass its URL on this machine. Outpost checks that the page answers and returns the address that works on the user's Mac and in browser_open. Link that address in your reply, not the machine's own.",
  parameters: {
    type: "object", additionalProperties: false, required: ["url"],
    properties: { url: { type: "string", description: "The page on this machine, such as http://localhost:5173/pricing. Include the port." } },
  },
  policy: { source: "preview" },
};

/** @param {(port: number) => Promise<{port: number}>} open Opens or reuses the local address for a machine port. */
export function cloudPreviewRuntime({ open, onVerified = () => {}, fetchImpl = fetch }) {
  return {
    tools: [CLOUD_PREVIEW_TOOL],
    async executeTool(_name, args = {}, meta = {}) {
      const url = new URL(args.url);
      if (url.protocol !== "http:" || ![...LOOPBACK, "0.0.0.0"].includes(url.hostname) || !Number(url.port)) throw new Error("Pass an http://localhost URL with a port on the cloud machine.");
      const { port } = await open(Number(url.port));
      const href = `http://127.0.0.1:${port}${url.pathname}${url.search}${url.hash}`;
      const signal = AbortSignal.any([AbortSignal.timeout(20_000), ...(meta.signal ? [meta.signal] : [])]);
      const response = await fetchImpl(href, { redirect: "manual", signal, headers: { accept: "text/html" } });
      await response.body?.cancel();
      if (response.status >= 400) throw new Error(`The page answered with HTTP ${response.status}. Check that the server is running on port ${url.port} and listens on 0.0.0.0, and check the path.`);
      onVerified(href);
      return { text: JSON.stringify({ url: href, status: response.status }), activity: { kind: "tool", label: "Opened cloud preview", detail: href, status: "completed" } };
    },
  };
}
