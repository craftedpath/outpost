import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { generatedImageCalls, imageGroupSummary, withoutGeneratedImages } from "../src/generatedImages.js";
import { imageToolActivity } from "../electron/ai/image-generation.mjs";
import { activityForPiTool } from "../electron/ai/pi-events.mjs";
import { activityForClaudeTool } from "../electron/ai/claude-code-session.mjs";

const source = (path) => readFile(new URL(path, import.meta.url), "utf8");
const [component, styles, transcript] = await Promise.all([
  source("../src/GeneratedImages.jsx"),
  source("../src/generatedImages.css"),
  source("../src/WorkTranscript.jsx"),
]);

test("a generate_image call becomes an image row in both runtimes, with the path once saved", () => {
  const running = imageToolActivity({ prompt: "A fox in snow", size: "1536x1024" });
  assert.deepEqual(running, { kind: "tool", label: "Generating image", detail: "A fox in snow", image: { prompt: "A fox in snow", size: "1536x1024" } });
  const saved = imageToolActivity({ prompt: "A fox", size: "huge" }, { status: "completed", path: "/data/images/fox.jpg" });
  assert.equal(saved.label, "Generated image");
  assert.deepEqual(saved.image, { prompt: "A fox", size: "auto", path: "/data/images/fox.jpg" }, "unknown sizes read as auto");
  assert.deepEqual(activityForPiTool("generate_image", { prompt: "A fox" }, { details: { activity: { status: "completed", path: "/tmp/a.png" } } }).image, { prompt: "A fox", size: "auto", path: "/tmp/a.png" }, "Pi carries the path from the tool's own activity");
  assert.deepEqual(activityForClaudeTool("mcp__outpost__generate_image", { prompt: "A fox", size: "1024x1024" }, { status: "completed", path: "/tmp/b.png" }).image, { prompt: "A fox", size: "1024x1024", path: "/tmp/b.png" }, "Claude Code does too");
  assert.equal(activityForPiTool("read", { path: "a.js" }).image, undefined, "other tools are untouched");
});

test("a run's image calls are read from its work items, in order, with honest phases", () => {
  const work = {
    items: [
      { type: "message", id: "m1", text: "On it." },
      { type: "tool", id: "a", status: "completed", image: { prompt: "One", size: "1536x1024", path: "/i/one.jpg" }, durationMs: 31000 },
      { type: "tool", id: "b", status: "in_progress", image: { prompt: "Two", size: "auto" } },
      { type: "tool", id: "c", status: "failed", error: "Image generation failed (429).", image: { prompt: "Three", size: "auto" } },
      { type: "tool", id: "d", status: "completed", image: { prompt: "Four", size: "auto" } },
      { type: "tool", id: "e", status: "completed", label: "Read file" },
    ],
  };
  const live = generatedImageCalls(work, { running: true });
  assert.deepEqual(live.map((call) => [call.id, call.phase]), [["a", "done"], ["b", "generating"], ["c", "failed"], ["d", "failed"]]);
  assert.equal(live[0].src, "/i/one.jpg");
  assert.equal(live[2].message, "Image generation failed (429).");
  assert.equal(live[3].message, "The image was not saved.", "a call that finished without a file reads as failed");
  assert.equal(generatedImageCalls(work, { running: false })[1].phase, "stopped", "a call cut off when the run ended reads as stopped, not forever generating");
  assert.equal(imageGroupSummary(live), "1 of 4 ready, 2 failed");
  assert.equal(imageGroupSummary([{ phase: "done" }, { phase: "stopped" }]), "1 ready, 1 stopped");
  assert.deepEqual(generatedImageCalls({ items: [] }), []);
});

test("the answer skips the images the block already shows, and keeps the rest", () => {
  const reply = "Here it is.\n\n![a fox](/data/My%20Images/fox.jpg)\n\nAnd a diagram: ![chart](https://example.com/c.png)";
  assert.equal(withoutGeneratedImages(reply, ["/data/My Images/fox.jpg"]), "Here it is.\n\nAnd a diagram: ![chart](https://example.com/c.png)");
  assert.equal(withoutGeneratedImages("![x](file:///data/x.png \"title\") done", ["/data/x.png"]), "done", "file URLs and titles still match");
  assert.equal(withoutGeneratedImages(reply, []), reply, "nothing changes when no images were generated");
  assert.match(transcript, /const answerText = withoutGeneratedImages\(finalText, imagePaths\);/);
  assert.match(transcript, /if \(entry\.type === "images"\) return <div key=\{entry\.id\} className="work-transcript__images"><GeneratedImages calls=\{entry\.calls\} \/><\/div>;/, "the chat renders each batch of images in the work where the run made it");
  assert.match(transcript, /workTimeline\(work, imageCalls\)/);
  assert.match(transcript, /generatedImageCalls\(work, \{ running: toolsRunning \}\)/);
  assert.doesNotMatch(transcript, /onCancel=|onRetry=/, "the chat offers no per-image cancel or retry: a run cannot stop one tool call");
});

test("the chat's images reuse the message gallery, lone-image frame, lightbox, and local image loading", () => {
  assert.match(component, /import \{ ImageLightbox, ThreadImageActions, useImageLightbox \} from "\.\/ImageLightbox\.jsx";/);
  assert.match(component, /import \{ MessageFileRootContext, useLocalImageSource \} from "\.\/MessageText";/, "pictures load from disk the way chat images do");
  for (const name of ["message__gallery", "message__gallery-stage", "message__gallery-slide", "message__gallery-thumbs", "message__gallery-thumb", "message__gallery-count", "message__gallery-nav--prev", "message__image-frame", "message__image-open"]) {
    assert.match(component, new RegExp(`className=[{"\`][^>]*${name}`), `uses ${name}`);
  }
  assert.match(component, /shownCalls\.length === 1\s*\? <SingleCall/, "one call uses the lone-image view");
  assert.match(component, /\.filter\(\(\{ call, source \}\) => call\.phase === "done" && source\)/, "the lightbox steps through finished pictures only");
  assert.match(component, /role="tablist" aria-orientation="vertical"/);
});

test("running images show the faint logo among stars, with no badge", () => {
  assert.doesNotMatch(component, /CircleNotch|image-job__spinner|<canvas|image-job__status/, "no spinner, canvas, or badge on the image");
  assert.match(component, /import \{ DomeMark \} from "\.\/DomeMark\.jsx";/);
  assert.match(component, /<DomeMark small=\{small\} working=\{animate\} \/>/);
  assert.match(component, /<span className="image-job__stars" \/>\s*<span className="image-job__stars is-mid" \/>\s*<span className="image-job__stars is-edge" \/>/);
  assert.match(component, /animate=\{active\}/, "gallery slides that are not on screen hold the mark still");
  assert.match(styles, /\.image-job__frame:is\(\.is-generating, \.is-developing\), \.image-jobs-thumb__blank \{ background: var\(--fill-quiet\); \}/);
  assert.match(styles, /\.image-job__mark \{[^}]*color: var\(--quiet\); opacity: 0\.55;/);
  assert.match(styles, /\.image-job__mark \.dome-mark \{[^}]*width: clamp\(16px, 14%, 56px\);/);
  assert.doesNotMatch(styles, /\.image-job__frame \{[^}]*border:/, "the frame has no border");
  assert.match(styles, /\.image-job__frame\.is-fill:is\(\.is-generating, \.is-developing\) \{ background: transparent; \}/);
  const reach = (layer) => Number(new RegExp(`\\.image-job__stars\\.${layer} \\{ --reach: (\\d+)%`).exec(styles)?.[1]);
  assert.ok(38 < reach("is-mid") && reach("is-mid") < reach("is-edge"), "star layers start closer to the edge one after another");
  const tileArea = (layer) => new RegExp(`\\.image-job__stars\\.${layer} \\{[^}]*background-size: ([^;]+);`).exec(styles)[1]
    .split(",").reduce((sum, size) => sum + 1 / size.trim().split(/\s+/).reduce((area, part) => area * parseFloat(part), 1), 0);
  assert.ok(tileArea("is-edge") > tileArea("is-mid") * 2, "stars thicken toward the edge");
});

test("a call's picture arrives once, as the mark lifts away", () => {
  assert.match(component, /call\.phase === "done" && seen\.current\.has\(call\.id\) && !arrived\.current\.has\(call\.id\)/, "only a call seen generating arrives, and only once, so history loads settled");
  const arrivalEffect = component.match(/useEffect\(\(\) => \{\n    if \(!finishing\.length\) return;[\s\S]*?\}, \[finishing\.join\("\|"\)\]\);/)?.[0] || "";
  assert.ok(arrivalEffect, "the arrival effect is found");
  assert.doesNotMatch(arrivalEffect, /return \(\) =>/, "marking calls arrived empties `finishing`, so a cleanup there would cancel the timer and leave the picture developing, with no way to open it");
  assert.match(component, /useEffect\(\(\) => \(\) => timers\.current\.forEach\(\(timer\) => window\.clearTimeout\(timer\)\), \[\]\);/, "arrival timers clear only on unmount");
  assert.match(styles, /from \{ clip-path: circle\(0% at 50% 48%\); filter: blur\(14px\);/, "the picture opens out from the mark");
  assert.match(styles, /@keyframes image-job-mark-leave \{ to \{ opacity: 0; transform: scale\(1\.12\); filter: blur\(8px\); \} \}/);
  assert.match(component, /\{running && onCancel \?/, "Cancel shows only where it is offered");
  assert.match(component, /\{onRetry \?/, "Retry too");
});
