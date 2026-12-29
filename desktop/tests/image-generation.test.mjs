import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, readFile, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  GENERATE_IMAGE_TOOL,
  createConnectedImageGenerationRuntime,
  createImageGenerationRuntime,
  imageFormatFor,
  imageGenerationBackend,
  modelCanDriveImageTool,
  imageOutputPath,
  imageRequestBody,
  readGeneratedImage,
  requestedImagePath,
} from "../electron/ai/image-generation.mjs";
import { antigravityImageTask, generateAntigravityImage } from "../electron/ai/antigravity-image.mjs";
import { createOpenRouterImageCatalog, generateOpenRouterImage, OPENROUTER_IMAGE_CATALOG_TTL } from "../electron/ai/openrouter-image.mjs";
import { createRoutedImageRuntime } from "../electron/ai/routed-image-generation.mjs";
import { normalizeImageProvider } from "../src/imageProvider.js";
import { imageOutputDir, runPiAgent } from "../electron/ai/pi-session.mjs";
import { buildToolCatalog, classifyToolCall } from "../electron/ai/tool-policy.mjs";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString("base64");

function sse(events) {
  return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), { status: 200 });
}

function fakeJwt(accountId) {
  const payload = Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: accountId } })).toString("base64url");
  return `header.${payload}.sig`;
}

test("only OpenAI sign-in and API keys get the hosted image tool", () => {
  assert.equal(imageGenerationBackend("openai-codex").url, "https://chatgpt.com/backend-api/codex/responses");
  assert.equal(imageGenerationBackend("openai").url, "https://api.openai.com/v1/responses");
  assert.equal(imageGenerationBackend("anthropic"), null);
  assert.equal(createImageGenerationRuntime({ providerId: "fireworks", model: { id: "x" }, modelRuntime: { getAuth() {} }, outputDir: "/tmp" }), null);
});

test("image requests use the hosted image_generation tool in the chosen format", () => {
  const body = imageRequestBody({ model: "gpt-5.5", prompt: "a reef", size: "1536x1024", background: "transparent", format: "png" });
  assert.deepEqual(body.tools, [{ type: "image_generation", output_format: "png", size: "1536x1024", background: "transparent" }]);
  assert.equal(body.stream, true);
  assert.equal(body.store, false);
  assert.deepEqual(imageRequestBody({ model: "m", prompt: "p", size: "huge" }).tools, [{ type: "image_generation", output_format: "png" }]);
  assert.deepEqual(imageRequestBody({ model: "m", prompt: "p", background: "transparent", format: "jpeg" }).tools, [{ type: "image_generation", output_format: "jpeg", output_compression: 85 }], "JPEG has no transparency to ask for");
});

test("images are JPEG unless they need transparency or the file name asks for a format", () => {
  assert.equal(imageFormatFor({}), "jpeg");
  assert.equal(imageFormatFor({ background: "opaque" }), "jpeg");
  assert.equal(imageFormatFor({ background: "transparent" }), "png");
  assert.equal(imageFormatFor({ filename: "art/hero.png" }), "png");
  assert.equal(imageFormatFor({ filename: "art/sprite.JPG", background: "transparent" }), "jpeg");
  assert.equal(imageFormatFor({ filename: "art/hero.webp" }), "jpeg", "unsupported extensions fall back to the default");
});

test("generated images are read from the stream and fail clearly without one", async () => {
  const image = await readGeneratedImage(sse([
    { type: "response.output_item.done", item: { type: "image_generation_call", result: PNG, revised_prompt: "reef" } },
    { type: "response.completed", response: { output: [] } },
  ]));
  assert.equal(image.data, PNG);
  assert.equal(image.revisedPrompt, "reef");
  await assert.rejects(() => readGeneratedImage(sse([{ type: "response.failed", response: { error: { message: "policy" } } }])), /policy/);
  await assert.rejects(() => readGeneratedImage(sse([{ type: "response.completed", response: { output: [] } }])), /without returning an image/);
});

test("image file names stay inside their folder and take the format's extension", () => {
  assert.equal(imageOutputPath("/work/out", { filename: "tracks/reef" }), "/work/out/tracks/reef.png");
  assert.equal(imageOutputPath("/work/out", { filename: "tracks/reef.png", format: "jpeg" }), "/work/out/tracks/reef.jpg");
  assert.equal(imageOutputPath("/work/out", { filename: "../../etc/x.png", prompt: "Reef World", now: 5 }), "/work/out/reef-world-5.png");
  assert.equal(imageOutputPath("/work/out", { prompt: "Reef World", format: "jpeg", now: 5 }), "/work/out/reef-world-5.jpg");
  assert.equal(requestedImagePath("/work/game", "art/hero.jpeg", "jpeg"), "/work/game/art/hero.jpeg");
  assert.equal(requestedImagePath("/work/game", "../hero.png", "png"), "");
  assert.equal(requestedImagePath("/work/game", "", "png"), "");
});

test("generated images live in Outpost's app data, never the chat's folder", () => {
  assert.equal(imageOutputDir({ userDataPath: "/data" }), "/data/generated-images");
  assert.equal(imageOutputDir({ workingDirectory: "/Users/me/game", userDataPath: "/data" }), "/data/generated-images");
});

test("generate_image calls the Codex backend with the ChatGPT account and saves a JPEG", async () => {
  const outputDir = await mkdtemp(join(tmpdir(), "orbit-imagegen-"));
  let request;
  const runtime = createImageGenerationRuntime({
    providerId: "openai-codex",
    model: { id: "gpt-5.5" },
    modelRuntime: { getAuth: async (id) => (id === "openai-codex" ? { auth: { apiKey: fakeJwt("acct_1") } } : undefined) },
    outputDir,
    fetchImpl: async (url, init) => {
      request = { url, init };
      return sse([{ type: "response.output_item.done", item: { type: "image_generation_call", result: PNG } }]);
    },
  });
  assert.equal(runtime.tools[0].name, GENERATE_IMAGE_TOOL);
  const result = await runtime.executeTool(GENERATE_IMAGE_TOOL, { prompt: "Tideglass Reef", filename: "reef" });
  assert.equal(request.url, "https://chatgpt.com/backend-api/codex/responses");
  assert.equal(request.init.headers["chatgpt-account-id"], "acct_1");
  assert.equal(JSON.parse(request.init.body).model, "gpt-5.5");
  assert.equal(JSON.parse(request.init.body).tools[0].output_format, "jpeg");
  assert.equal(result.activity.status, "completed");
  assert.equal(result.activity.path, join(outputDir, "reef.jpg"));
  assert.match(result.text, /!\[tideglass reef\]\(/);
  assert.equal(result.imageDataUrl, undefined, "no base64 copy for Pi to store in the session file");
  assert.equal((await readFile(join(outputDir, "reef.jpg"))).toString("base64"), PNG);
});

test("generate_image writes into the project only for a requested file name", async () => {
  const outputDir = await mkdtemp(join(tmpdir(), "orbit-imagegen-store-"));
  const projectDir = await mkdtemp(join(tmpdir(), "orbit-imagegen-project-"));
  const runtime = createImageGenerationRuntime({
    providerId: "openai",
    model: { id: "gpt-5.5" },
    modelRuntime: { getAuth: async () => ({ auth: { apiKey: "sk-test" } }) },
    outputDir,
    projectDir,
    fetchImpl: async () => sse([{ type: "response.output_item.done", item: { type: "image_generation_call", result: PNG } }]),
  });
  const named = await runtime.executeTool(GENERATE_IMAGE_TOOL, { prompt: "hero", filename: "art/hero.png" });
  assert.equal(named.activity.path, join(projectDir, "art", "hero.png"));
  const chatOnly = await runtime.executeTool(GENERATE_IMAGE_TOOL, { prompt: "Hero Sketch" });
  assert.ok(chatOnly.activity.path.startsWith(join(outputDir, "hero-sketch-")), chatOnly.activity.path);
  const escaping = await runtime.executeTool(GENERATE_IMAGE_TOOL, { prompt: "hero", filename: "../outside.png" });
  assert.ok(escaping.activity.path.startsWith(join(outputDir, "hero-")), "a name outside the project falls back to Outpost's storage");
});

test("generate_image falls back to PNG when the backend rejects JPEG", async () => {
  const outputDir = await mkdtemp(join(tmpdir(), "orbit-imagegen-fallback-"));
  const formats = [];
  const runtime = createImageGenerationRuntime({
    providerId: "openai-codex",
    model: { id: "gpt-5.5" },
    modelRuntime: { getAuth: async () => ({ auth: { apiKey: fakeJwt("acct_1") } }) },
    outputDir,
    fetchImpl: async (_url, init) => {
      const format = JSON.parse(init.body).tools[0].output_format;
      formats.push(format);
      return format === "jpeg"
        ? new Response("unsupported output_format", { status: 400 })
        : sse([{ type: "response.output_item.done", item: { type: "image_generation_call", result: PNG } }]);
    },
  });
  const result = await runtime.executeTool(GENERATE_IMAGE_TOOL, { prompt: "reef", filename: "reef" });
  assert.deepEqual(formats, ["jpeg", "png"]);
  assert.equal(result.activity.path, join(outputDir, "reef.png"));
});

test("generate_image reports failures instead of throwing", async () => {
  const runtime = createImageGenerationRuntime({
    providerId: "openai",
    model: { id: "gpt-5.5" },
    modelRuntime: { getAuth: async () => ({ auth: { apiKey: "sk-test" } }) },
    outputDir: "/tmp/unused",
    fetchImpl: async () => new Response("bad request", { status: 400 }),
  });
  const result = await runtime.executeTool(GENERATE_IMAGE_TOOL, { prompt: "reef" });
  assert.equal(result.activity.status, "failed");
  assert.match(result.text, /400/);
});

test("runtimes without an image model borrow the connected OpenAI sign-in", async () => {
  const modelRuntime = (connected) => ({
    hasConfiguredAuth: (id) => connected.includes(id),
    getAvailableSnapshot: () => connected.flatMap((provider) => [
      { provider, id: "gpt-5.5", input: ["text", "image"] },
      { provider, id: "gpt-6.1-sol", input: ["text", "image"] },
      { provider, id: "gpt-6.2-codex-spark", input: ["text"] },
      { provider, id: "gpt-6-sol", input: ["text", "image"] },
    ]),
    getAuth: async (id) => (connected.includes(id) ? { auth: { apiKey: id === "openai-codex" ? fakeJwt("acct_2") : "sk-test" } } : undefined),
  });
  const urls = [];
  const models = [];
  const fetchImpl = async (url, init) => {
    urls.push(url);
    models.push(JSON.parse(init.body).model);
    return sse([{ type: "response.output_item.done", item: { type: "image_generation_call", result: PNG } }]);
  };
  const outputDir = await mkdtemp(join(tmpdir(), "orbit-imagegen-connected-"));

  assert.equal(createConnectedImageGenerationRuntime({ modelRuntime: modelRuntime(["anthropic"]), outputDir }), null);
  assert.equal(createConnectedImageGenerationRuntime({ modelRuntime: modelRuntime(["openai-codex"]), outputDir: "" }), null);

  await createConnectedImageGenerationRuntime({ modelRuntime: modelRuntime(["openai", "openai-codex"]), outputDir, fetchImpl })
    .executeTool(GENERATE_IMAGE_TOOL, { prompt: "reef" });
  await createConnectedImageGenerationRuntime({ modelRuntime: modelRuntime(["openai"]), outputDir, fetchImpl })
    .executeTool(GENERATE_IMAGE_TOOL, { prompt: "reef" });
  assert.deepEqual(urls, ["https://chatgpt.com/backend-api/codex/responses", "https://api.openai.com/v1/responses"], "ChatGPT sign-in wins over an API key");
  assert.deepEqual(models, ["gpt-6.1-sol", "gpt-6.1-sol"], "the newest image-capable model in the live catalog, never a text-only one");
});

test("Pi runs on any provider get generate_image when an OpenAI sign-in is connected", async () => {
  const folder = await mkdtemp(join(tmpdir(), "orbit-imagegen-pi-"));
  async function toolsFor(provider, connected, runModel = { id: "m", provider, input: ["text", "image"] }) {
    let names = [];
    const catalog = [runModel, ...connected.filter((id) => id.startsWith("openai")).map((id) => ({ id: "gpt-6.1-sol", provider: id, input: ["text", "image"] }))];
    await runPiAgent({
      request: { providerId: provider, model: runModel.id, prompt: "draw" },
      workingDirectory: folder,
      userDataPath: folder,
      persistSession: false,
      modelRuntime: {
        hasConfiguredAuth: (id) => connected.includes(id),
        getModel: (id, model) => catalog.find((entry) => entry.provider === id && entry.id === model),
        getModels: () => catalog,
        getAvailableSnapshot: () => catalog,
        getAuth: async () => undefined,
      },
      createSession: async (options) => {
        names = options.customTools.map((tool) => tool.name);
        return { session: { subscribe: () => () => {}, abort() {}, steer() {}, followUp() {}, async prompt() {}, dispose() {} } };
      },
      signal: AbortSignal.timeout(20_000),
    });
    return names;
  }
  for (const provider of ["anthropic", "google", "openrouter", "fireworks"]) {
    assert.ok((await toolsFor(provider, [provider, "openai-codex"])).includes(GENERATE_IMAGE_TOOL), `${provider} borrows ChatGPT sign-in`);
  }
  assert.ok((await toolsFor("openai-codex", ["openai-codex"])).includes(GENERATE_IMAGE_TOOL));
  const spark = { id: "gpt-5.3-codex-spark", provider: "openai-codex", input: ["text"] };
  assert.ok((await toolsFor("openai-codex", ["openai-codex"], spark)).includes(GENERATE_IMAGE_TOOL), "a text-only Codex run borrows the newest image-capable model");
  assert.ok(!(await toolsFor("anthropic", ["anthropic"])).includes(GENERATE_IMAGE_TOOL), "no OpenAI sign-in, no image tool");
  assert.equal(modelCanDriveImageTool({ input: ["text"] }), false);
  assert.equal(modelCanDriveImageTool({ input: ["text", "image"] }), true);
});

test("the permission policy treats image generation as internet use", () => {
  const runtime = createImageGenerationRuntime({ providerId: "openai-codex", model: { id: "m" }, modelRuntime: { getAuth() {} }, outputDir: "/tmp" });
  const catalog = buildToolCatalog({ image: runtime });
  assert.equal(classifyToolCall({ toolName: GENERATE_IMAGE_TOOL, input: { prompt: "reef" } }, { catalog }).effect, "network");
});

test("the image default is independent of the chat provider and one request can override it", async () => {
  assert.equal(normalizeImageProvider(undefined), "auto");
  assert.equal(normalizeImageProvider("openai"), "auto");
  const calls = [];
  const backends = Object.fromEntries(["openai-codex", "google-antigravity"].map((id) => [
    id,
    ({ prompt, images }) => {
      calls.push({ id, prompt, images });
      return `/generated/${id}.png`;
    },
  ]));
  const images = [{ dataUrl: "data:image/png;base64,abc" }];
  const runtime = createRoutedImageRuntime({ preferred: "google-antigravity", chatProvider: "openai-codex", backends, images });
  const first = await runtime.executeTool(GENERATE_IMAGE_TOOL, { prompt: "Edit my reference", size: "1536x1024" });
  assert.equal(first.activity.provider, "google-antigravity");
  assert.match(first.text, /generated with Google Antigravity/);
  assert.match(calls[0].prompt, /1536x1024/);
  assert.deepEqual(calls[0].images, images);
  const second = await runtime.executeTool(GENERATE_IMAGE_TOOL, { prompt: "Draw a moon", provider: "openai-codex" });
  assert.equal(second.activity.provider, "openai-codex");
  const third = await runtime.executeTool(GENERATE_IMAGE_TOOL, { prompt: "Draw a star" });
  assert.equal(third.activity.provider, "google-antigravity", "the override does not change the default");
  const automatic = createRoutedImageRuntime({ preferred: "auto", chatProvider: "openai-codex", backends });
  assert.equal((await automatic.executeTool(GENERATE_IMAGE_TOOL, { prompt: "Draw a ring" })).activity.provider, "openai-codex");
});

test("image routing reports disconnection or failure without silently switching accounts", async () => {
  const runtime = createRoutedImageRuntime({
    preferred: "google-antigravity",
    backends: { "openai-codex": () => assert.fail("the explicit preference must never fall back") },
  });
  const disconnected = await runtime.executeTool(GENERATE_IMAGE_TOOL, { prompt: "Draw a moon" });
  assert.match(disconnected.text, /Connect Google Antigravity/);
  assert.equal(disconnected.activity.status, "failed");

  const failing = createRoutedImageRuntime({
    preferred: "google-antigravity",
    backends: {
      "google-antigravity": () => { throw new Error("Quota exceeded"); },
      "openai-codex": () => assert.fail("a failed request must never fall back"),
    },
  });
  assert.match((await failing.executeTool(GENERATE_IMAGE_TOOL, { prompt: "Draw a moon" })).text, /Quota exceeded/);
});

test("an Antigravity image turn imports only reported images from its own session", async (t) => {
  const userDataPath = await mkdtemp(join(tmpdir(), "orbit-antigravity-image-"));
  t.after(() => rm(userDataPath, { recursive: true, force: true }));
  const outputDir = join(userDataPath, "generated-images");
  const image = Buffer.from(PNG, "base64");
  const outside = join(userDataPath, "outside.png");
  await writeFile(outside, image);
  const sessionId = "image-session";
  const paths = [];
  const connect = ({ cwd }, operation, { onUpdate }) => operation({
    onCancel() {},
    async request(method, params) {
      if (method === "session/new") {
        assert.deepEqual(params.mcpServers, []);
        assert.equal(params.cwd, cwd);
        return { sessionId };
      }
      if (method === "session/close") return {};
      assert.equal(method, "session/prompt");
      assert.match(params.prompt[0].text, /draw the moon/);
      const tree = join(userDataPath, "antigravity-cli", ".gemini", "antigravity-cli", "brain", sessionId);
      await mkdir(tree, { recursive: true });
      const link = join(cwd, "outside-link.png");
      await symlink(outside, link);
      const valid = join(tree, "output.png");
      if (paths.length === 0) {
        await writeFile(valid, image);
        // Left over from an earlier turn, so the unreported-image fallback skips it.
        await utimes(valid, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
      }
      const emit = (id, imagePath) => onUpdate({
        sessionId: id, update: { sessionUpdate: "tool_call_update", status: "completed", rawOutput: { imagePath } },
      });
      emit("old-session", valid);
      emit(sessionId, outside);
      emit(sessionId, link);
      if (paths.length === 0) emit(sessionId, valid);
      paths.push(cwd);
      return { stopReason: "end_turn" };
    },
  });
  const options = { executable: "agy", userDataPath, outputDir, prompt: "draw the moon", connect };
  const result = await generateAntigravityImage(options);
  assert.match(result, /generated-images[/\\]antigravity-.*\.png$/);
  assert.deepEqual(await readFile(result), image);
  await assert.rejects(readFile(paths[0]), { code: "ENOENT" });
  await assert.rejects(generateAntigravityImage(options), /did not return a generated image/);
});

test("an Antigravity image turn finds an unreported image the session saved during this turn", async (t) => {
  const userDataPath = await mkdtemp(join(tmpdir(), "orbit-antigravity-image-"));
  t.after(() => rm(userDataPath, { recursive: true, force: true }));
  const outputDir = join(userDataPath, "generated-images");
  const image = Buffer.from(PNG, "base64");
  const sessionId = "helper-session";
  const tree = join(userDataPath, "antigravity-cli", ".gemini", "antigravity-cli", "brain", sessionId);
  await mkdir(join(tree, ".user_uploaded"), { recursive: true });
  const old = join(tree, "earlier.png");
  await writeFile(old, Buffer.from("not this one, an older turn"));
  await utimes(old, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
  const connect = (_options, operation) => operation({
    onCancel() {},
    async request(method) {
      if (method === "session/new") return { sessionId };
      if (method === "session/close") return {};
      // 1.5.22: an image helper saves the file and reports no imagePath.
      await writeFile(join(tree, ".user_uploaded", "uploaded_media_0.png"), Buffer.from("upload, not output"));
      await writeFile(join(tree, "notes.md"), "plan");
      await writeFile(join(tree, "sea_turtle_123.png"), image);
      return { stopReason: "end_turn" };
    },
  });
  const result = await generateAntigravityImage({ executable: "agy", userDataPath, outputDir, prompt: "a turtle", connect });
  assert.match(result, /generated-images[/\\]antigravity-.*\.png$/);
  assert.deepEqual(await readFile(result), image);
});

test("an Antigravity image turn names the native tool's AspectRatio, ImageName and ImagePaths", () => {
  const task = antigravityImageTask({ prompt: "A hero banner", size: "1536x1024", filename: "art/Hero Banner.png", referencePaths: ["/tmp/x/reference-1.png"] });
  assert.match(task, /generate_image tool once with ImageName "hero-banner", AspectRatio "3:2", ImagePaths \["\/tmp\/x\/reference-1.png"\]/);
  assert.match(task, /Prompt:\nA hero banner$/);
  const plain = antigravityImageTask({ prompt: "A small moon", size: "auto" });
  assert.match(plain, /ImageName "a-small-moon"\. Do not perform other work/);
  assert.doesNotMatch(plain, /AspectRatio|ImagePaths/);
  assert.match(antigravityImageTask({ prompt: "x", size: "1024x1536" }), /AspectRatio "2:3"/);
});

test("an Antigravity image turn hands references to AGY as files and never returns one as the result", async (t) => {
  const userDataPath = await mkdtemp(join(tmpdir(), "orbit-antigravity-image-"));
  t.after(() => rm(userDataPath, { recursive: true, force: true }));
  const outputDir = join(userDataPath, "generated-images");
  const image = Buffer.from(PNG, "base64");
  const sessionId = "reference-session";
  const connect = ({ cwd }, operation, { onUpdate }) => operation({
    onCancel() {},
    async request(method, params) {
      if (method === "session/new") return { sessionId };
      if (method === "session/close") return {};
      const [text, inline] = params.prompt;
      assert.equal(inline.type, "image", "the model still sees the reference");
      const [reference] = JSON.parse(/ImagePaths (\[[^\]]*\])/.exec(text.text)[1]);
      assert.ok(reference.startsWith(cwd));
      assert.deepEqual(await readFile(reference), image);
      // AGY reports the reference it read; Outpost must skip it and take the real output.
      onUpdate({ sessionId, update: { sessionUpdate: "tool_call_update", status: "completed", rawOutput: { imagePath: reference } } });
      await writeFile(join(cwd, "edited.png"), edited);
      return { stopReason: "end_turn" };
    },
  });
  const edited = Buffer.concat([image, Buffer.from("with a hat")]);
  const result = await generateAntigravityImage({
    executable: "agy", userDataPath, outputDir, prompt: "add a hat", size: "1024x1024", images: [{ dataUrl: `data:image/png;base64,${PNG}` }], connect,
  });
  assert.deepEqual(await readFile(result), edited);
});

test("an Antigravity image turn refuses what the native tool cannot do before starting a session", async () => {
  const connect = () => assert.fail("no session for a request AGY cannot honor");
  const base = { executable: "agy", userDataPath: tmpdir(), outputDir: tmpdir(), prompt: "a logo", connect };
  await assert.rejects(generateAntigravityImage({ ...base, background: "transparent" }), /cannot make transparent backgrounds/);
  const images = Array.from({ length: 4 }, () => ({ dataUrl: `data:image/png;base64,${PNG}` }));
  await assert.rejects(generateAntigravityImage({ ...base, images }), /at most 3 reference images, and this request has 4/);
});

test("OpenRouter is available as an explicit image default or override and stays out of Automatic", async () => {
  const backends = { openrouter: ({ imagePrompt }) => {
    assert.equal(imagePrompt, "A moon");
    return "/images/openrouter.png";
  } };
  assert.equal(normalizeImageProvider("openrouter"), "openrouter");
  const automatic = createRoutedImageRuntime({ preferred: "auto", chatProvider: "openrouter", backends });
  assert.equal((await automatic.executeTool(GENERATE_IMAGE_TOOL, { prompt: "A moon" })).activity.status, "failed");
  assert.equal((await automatic.executeTool(GENERATE_IMAGE_TOOL, { prompt: "A moon", provider: "openrouter" })).activity.provider, "openrouter");
  const selected = createRoutedImageRuntime({ preferred: "openrouter", backends });
  assert.equal((await selected.executeTool(GENERATE_IMAGE_TOOL, { prompt: "A moon" })).activity.provider, "openrouter");
});

test("OpenRouter sends the image prompt, reference and shape to its Image API and saves one result", async (t) => {
  const outputDir = await mkdtemp(join(tmpdir(), "orbit-openrouter-image-"));
  t.after(() => rm(outputDir, { recursive: true, force: true }));
  const controller = new AbortController();
  const url = `data:image/png;base64,${PNG}`;
  const path = await generateOpenRouterImage({
    apiKey: "test-key", outputDir, imagePrompt: "A moon", images: [{ dataUrl: url }],
    size: "1536x1024", background: "transparent", signal: controller.signal,
    async fetchImpl(endpoint, options) {
      assert.equal(endpoint, "https://openrouter.ai/api/v1/images");
      assert.equal(options.headers.Authorization, "Bearer test-key");
      assert.equal(options.signal, controller.signal);
      assert.deepEqual(JSON.parse(options.body), {
        model: "openai/gpt-image-1-mini", prompt: "A moon", n: 1, output_format: "png",
        aspect_ratio: "3:2", background: "transparent", input_references: [{ type: "image_url", image_url: { url } }],
      });
      return Response.json({ data: [{ b64_json: PNG }] });
    },
  });
  assert.match(path, /openrouter-.*\.png$/);
  assert.equal((await readFile(path)).toString("base64"), PNG);
});

test("OpenRouter credit errors and unsupported output fail without retrying", async () => {
  const options = { apiKey: "test-key", outputDir: "/tmp/unused", imagePrompt: "A moon" };
  let calls = 0;
  await assert.rejects(generateOpenRouterImage({
    ...options, fetchImpl: async () => {
      calls++;
      return new Response("Insufficient credits", { status: 402 });
    },
  }), /credit balance/);
  assert.equal(calls, 1);
  await assert.rejects(generateOpenRouterImage({
    ...options, fetchImpl: async () => Response.json({ data: [{ b64_json: "aGVsbG8=" }] }),
  }), /unsupported image format/);
});

test("OpenRouter refreshes the live raster catalog and retains the last successful result offline", async () => {
  let time = 0;
  let requests = 0;
  let offline = false;
  const model = (id, formats) => ({
    id, name: id, architecture: { input_modalities: ["text", "image"], output_modalities: ["image"] },
    supported_parameters: { output_format: { values: formats }, input_references: { max: 3 } },
  });
  const catalog = createOpenRouterImageCatalog({
    now: () => time,
    async fetchImpl(url) {
      requests++;
      assert.equal(url, "https://openrouter.ai/api/v1/images/models");
      if (offline) throw new Error("offline");
      return Response.json({ data: [model(`vendor/model-${requests}`, ["png", "webp"]), model("vendor/vector", ["svg"])] });
    },
  });
  const [first, same] = await Promise.all([catalog(), catalog()]);
  assert.equal(first, same);
  assert.equal(requests, 1);
  assert.deepEqual(first.models.map(({ value }) => value), ["vendor/model-1"]);
  assert.equal(first.models[0].references, 3);
  assert.equal(await catalog(), first);
  time += OPENROUTER_IMAGE_CATALOG_TTL;
  const refreshed = await catalog();
  assert.equal(refreshed.models[0].value, "vendor/model-2");
  offline = true;
  const stale = await catalog({ force: true });
  assert.equal(stale.stale, true);
  assert.equal(stale.models[0].value, "vendor/model-2");
});

test("OpenRouter generation uses the selected image model and its supported parameters", async (t) => {
  const outputDir = await mkdtemp(join(tmpdir(), "orbit-openrouter-model-"));
  t.after(() => rm(outputDir, { recursive: true, force: true }));
  const model = { value: "vendor/text-to-image", label: "Text to image", references: 0, aspectRatios: [], backgrounds: [], formats: [] };
  const options = {
    apiKey: "test-key", outputDir, model, imagePrompt: "A moon", size: "1536x1024",
    async fetchImpl(_url, request) {
      const body = JSON.parse(request.body);
      assert.deepEqual(body, { model: model.value, prompt: "A moon", n: 1 });
      return Response.json({ data: [{ b64_json: PNG }] });
    },
  };
  assert.ok(await generateOpenRouterImage(options));
  await assert.rejects(generateOpenRouterImage({ ...options, background: "transparent" }), /cannot make a transparent background/);
  await assert.rejects(generateOpenRouterImage({
    ...options, images: [{ dataUrl: `data:image/png;base64,${PNG}` }],
  }), /does not accept reference images/);
});

test("Automatic makes images on the chat's own account and never spends an explicit OpenRouter key automatically", async () => {
  const calls = [];
  const backend = (id) => () => { calls.push(id); return `/generated/${id}.png`; };
  const auto = createRoutedImageRuntime({ preferred: "auto", chatProvider: "openai-codex", backends: { "openai-codex": backend("openai-codex"), "google-antigravity": backend("google-antigravity") } });
  assert.equal((await auto.executeTool(GENERATE_IMAGE_TOOL, { prompt: "Draw a ring" })).activity.provider, "openai-codex");
  assert.match(auto.tools[0].description, /The current default is Codex\./);
  assert.match(auto.tools[0].description, /names Codex, Google Antigravity or OpenRouter/);
  const chosen = createRoutedImageRuntime({ preferred: "google-antigravity", chatProvider: "openai-codex", backends: { "openai-codex": backend("openai-codex"), "google-antigravity": backend("google-antigravity") } });
  assert.equal((await chosen.executeTool(GENERATE_IMAGE_TOOL, { prompt: "Draw a ring" })).activity.provider, "google-antigravity");
  const ownKeyOnly = createRoutedImageRuntime({ preferred: "auto", backends: { openrouter: backend("openrouter") } });
  assert.match((await ownKeyOnly.executeTool(GENERATE_IMAGE_TOOL, { prompt: "Draw a ring" })).text, /Choose Codex, Google Antigravity or OpenRouter/, "Automatic never spends the user's own OpenRouter key");
});

test("Nano Banana is never sent a background it cannot make", async () => {
  const banana = { value: "google/gemini-3-pro-image", label: "Nano Banana Pro", references: 14, aspectRatios: ["1:1", "3:2", "2:3"], backgrounds: [], formats: [] };
  await assert.rejects(generateOpenRouterImage({ apiKey: "k", model: banana, imagePrompt: "A cat", background: "transparent", outputDir: tmpdir(), fetchImpl: () => assert.fail("no request") }), /Nano Banana Pro cannot make a transparent background/);
});

test("the main process uses user-owned image backends without an Outpost gateway", async () => {
  const main = await readFile(new URL("../electron/main.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(main, /outpostAi\.baseUrl\(\)/);
  assert.match(main, /backends\[CODEX_PROVIDER_ID\]/);
  assert.match(main, /backends\.openrouter/);
});
