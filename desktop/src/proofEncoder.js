import { BufferTarget, CanvasSource, Mp4OutputFormat, Output, QUALITY_HIGH, canEncodeVideo } from "mediabunny";

/**
 * Turns a browser_record_proof take into an MP4 with WebCodecs. Main sends the page's
 * screencast frames, timed in seconds from the start, with the steps and clicks; this
 * resamples them to a steady frame rate, crops to the recorded part of the page, draws a
 * ring where each click landed, and returns the clip plus a contact sheet of frames the
 * agent looks at to check the clip shows its claim. Runs in Outpost's window because the
 * main process has no video encoder.
 */
const FPS = 30;
const MAX_WIDTH = 1280;
/** A crop of a small part of the page is enlarged up to this many times, so its text stays readable. */
const MAX_UPSCALE = 2;
const RING_SECONDS = 0.6;
const SHEET_THUMB_WIDTH = 420;
const SHEET_LABEL_HEIGHT = 30;
const SHEET_GAP = 8;
const SHEET_MAX = 6;

const even = (value) => Math.max(2, Math.floor(value / 2) * 2);

async function decodeFrame(base64) {
  const response = await fetch(`data:image/jpeg;base64,${base64}`);
  return createImageBitmap(await response.blob());
}

/** The part of each frame to show, in frame pixels, and the size of the clip. */
export function clipGeometry({ frameWidth, frameHeight, viewport, crop }) {
  const scale = frameWidth / Math.max(1, Number(viewport?.width) || frameWidth);
  let region = { x: 0, y: 0, width: frameWidth, height: frameHeight };
  if (crop && crop.width > 0 && crop.height > 0) {
    const x = Math.max(0, Math.min(frameWidth - 1, crop.x * scale));
    const y = Math.max(0, Math.min(frameHeight - 1, crop.y * scale));
    region = { x, y, width: Math.max(1, Math.min(frameWidth - x, crop.width * scale)), height: Math.max(1, Math.min(frameHeight - y, crop.height * scale)) };
  }
  const cssWidth = region.width / scale;
  const outputScale = Math.min(MAX_WIDTH / region.width, (cssWidth * MAX_UPSCALE) / region.width);
  return {
    scale,
    region,
    width: even(region.width * outputScale),
    height: even(region.height * outputScale),
  };
}

/** Times to show on the contact sheet: the end of each step, or four even points. */
export function sheetTimes(steps = [], duration = 0) {
  const end = Math.max(0, duration - 1 / FPS);
  if (steps.length) {
    return steps.slice(0, SHEET_MAX).map((step, index) => {
      const next = steps[index + 1]?.at ?? duration;
      return { at: Math.max(step.at, Math.min(end, next - 0.15)), label: `${index + 1}. ${step.label}` };
    });
  }
  return [0, 1 / 3, 2 / 3, 1].map((part, index) => ({ at: Math.min(end, duration * part), label: `${index + 1}.` }));
}

function drawClicks(context, clicks, time, geometry, outputScale) {
  for (const click of clicks) {
    const age = time - click.at;
    if (age < 0 || age > RING_SECONDS) continue;
    const progress = age / RING_SECONDS;
    const x = (click.x * geometry.scale - geometry.region.x) * outputScale;
    const y = (click.y * geometry.scale - geometry.region.y) * outputScale;
    const radius = (10 + 22 * (1 - (1 - progress) ** 3)) * Math.max(1, outputScale * geometry.scale * 0.75);
    const alpha = 1 - progress;
    context.save();
    context.lineWidth = 3 * Math.max(1, outputScale);
    context.strokeStyle = `rgb(0 0 0 / ${0.35 * alpha})`;
    context.beginPath();
    context.arc(x, y, radius + 1.5, 0, Math.PI * 2);
    context.stroke();
    context.strokeStyle = `rgb(255 255 255 / ${0.95 * alpha})`;
    context.lineWidth = 2 * Math.max(1, outputScale);
    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2);
    context.stroke();
    context.fillStyle = `rgb(255 255 255 / ${0.55 * alpha})`;
    context.beginPath();
    context.arc(x, y, 5 * Math.max(1, outputScale), 0, Math.PI * 2);
    context.fill();
    context.restore();
  }
}

function clock(seconds) {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

async function contactSheet(shots) {
  if (!shots.length) return "";
  const columns = Math.min(3, shots.length);
  const rows = Math.ceil(shots.length / columns);
  const thumbHeight = Math.round((shots[0].canvas.height / shots[0].canvas.width) * SHEET_THUMB_WIDTH);
  const sheet = new OffscreenCanvas(
    columns * SHEET_THUMB_WIDTH + (columns + 1) * SHEET_GAP,
    rows * (thumbHeight + SHEET_LABEL_HEIGHT) + (rows + 1) * SHEET_GAP,
  );
  const context = sheet.getContext("2d");
  context.fillStyle = "#16161a";
  context.fillRect(0, 0, sheet.width, sheet.height);
  shots.forEach((shot, index) => {
    const x = SHEET_GAP + (index % columns) * (SHEET_THUMB_WIDTH + SHEET_GAP);
    const y = SHEET_GAP + Math.floor(index / columns) * (thumbHeight + SHEET_LABEL_HEIGHT + SHEET_GAP);
    context.fillStyle = "#f2f2f4";
    context.font = "600 14px -apple-system, system-ui, sans-serif";
    context.textBaseline = "middle";
    const label = `${shot.label}  ${clock(shot.at)}`;
    context.fillText(label.length > 52 ? `${label.slice(0, 51)}…` : label, x + 2, y + SHEET_LABEL_HEIGHT / 2);
    context.drawImage(shot.canvas, x, y + SHEET_LABEL_HEIGHT, SHEET_THUMB_WIDTH, thumbHeight);
  });
  const blob = await sheet.convertToBlob({ type: "image/jpeg", quality: 0.82 });
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function encodeProofClip({ frames = [], duration = 0, viewport, crop = null, steps = [], clicks = [] }) {
  if (!frames.length) throw new Error("The recording has no frames.");
  let bitmap = await decodeFrame(frames[0].data);
  const geometry = clipGeometry({ frameWidth: bitmap.width, frameHeight: bitmap.height, viewport, crop });
  const { width, height, region } = geometry;
  const outputScale = width / region.width;
  const codec = (await canEncodeVideo("avc", { width, height })) ? "avc" : (await canEncodeVideo("vp9", { width, height })) ? "vp9" : "";
  if (!codec) throw new Error("This Mac cannot encode video here.");
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d", { alpha: false });
  context.imageSmoothingQuality = "high";
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target });
  const source = new CanvasSource(canvas, { codec, quality: QUALITY_HIGH, keyFrameInterval: 1 });
  output.addVideoTrack(source, { frameRate: FPS });
  await output.start();

  const total = Math.max(Number(duration) || 0, frames.at(-1).at + 1 / FPS, 1 / FPS);
  const ticks = Math.max(1, Math.round(total * FPS));
  const wanted = sheetTimes(steps, ticks / FPS);
  const shots = [];
  let index = 0;
  try {
    for (let tick = 0; tick < ticks; tick++) {
      const time = tick / FPS;
      // Frames arrive only when the page changes, so each one holds until the next.
      let next = index;
      while (next + 1 < frames.length && frames[next + 1].at <= time) next++;
      if (next !== index) {
        index = next;
        const decoded = await decodeFrame(frames[index].data);
        bitmap.close();
        bitmap = decoded;
      }
      context.fillStyle = "#fff";
      context.fillRect(0, 0, width, height);
      context.drawImage(bitmap, region.x, region.y, region.width, region.height, 0, 0, width, height);
      drawClicks(context, clicks, time, geometry, outputScale);
      while (shots.length < wanted.length && wanted[shots.length].at <= time + 0.5 / FPS) {
        const thumb = new OffscreenCanvas(SHEET_THUMB_WIDTH, Math.round((height / width) * SHEET_THUMB_WIDTH));
        thumb.getContext("2d").drawImage(canvas, 0, 0, thumb.width, thumb.height);
        shots.push({ canvas: thumb, at: wanted[shots.length].at, label: wanted[shots.length].label });
      }
      await source.add(time, 1 / FPS);
    }
    source.close();
    await output.finalize();
  } catch (error) {
    await output.cancel().catch(() => {});
    throw error;
  } finally {
    bitmap.close();
  }
  return {
    video: new Uint8Array(target.buffer),
    extension: "mp4",
    mimeType: "video/mp4",
    width,
    height,
    duration: ticks / FPS,
    sheet: await contactSheet(shots),
  };
}
