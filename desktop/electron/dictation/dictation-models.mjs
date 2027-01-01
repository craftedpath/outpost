import { createHash } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import { dictationLanguage } from "../../src/dictationLanguages.js";
import { MODEL_BASE_URL, MODEL_PACKS, VOICE_DETECTOR } from "./model-packs.mjs";

const PROGRESS_INTERVAL_MS = 120;

/**
 * The speech models on this Mac. A file only gets its real name after its
 * download matches the pinned checksum, so a file that exists is complete.
 */
export function createDictationModels({ directory, fetch: load = globalThis.fetch, packs = MODEL_PACKS, detector = VOICE_DETECTOR }) {
  const path = (item) => join(directory, item.file);
  const needed = (language) => [packs[dictationLanguage(language).pack], detector];
  const missing = (language) => needed(language).filter((item) => !existsSync(path(item)));

  async function fetchFile(item, { signal, onBytes }) {
    const partial = `${path(item)}.part`;
    const response = await load(`${MODEL_BASE_URL}/${item.file}.gz`, { signal });
    if (!response.ok || !response.body) throw new Error(`The speech model could not be downloaded (${response.status}).`);
    const hash = createHash("sha256");
    const count = new Transform({
      transform(chunk, _encoding, done) {
        hash.update(chunk);
        onBytes(chunk.length);
        done(null, chunk);
      },
    });
    try {
      await pipeline(Readable.fromWeb(response.body), count, createGunzip(), createWriteStream(partial), { signal });
      if (hash.digest("hex") !== item.sha256) throw new Error("The speech model arrived damaged. Try again.");
      await rename(partial, path(item));
    } finally {
      await rm(partial, { force: true });
    }
  }

  return {
    ready: (language) => missing(language).length === 0,
    bytes: (language) => needed(language).reduce((sum, item) => sum + item.bytes, 0),
    paths: (language) => ({ model: path(needed(language)[0]), vad: path(detector) }),
    async download(language, { signal, onProgress = () => {} } = {}) {
      await mkdir(directory, { recursive: true });
      const items = missing(language);
      const total = items.reduce((sum, item) => sum + item.bytes, 0);
      let received = 0;
      let told = 0;
      onProgress({ received, total });
      for (const item of items) {
        await fetchFile(item, {
          signal,
          onBytes(count) {
            received += count;
            if (Date.now() - told < PROGRESS_INTERVAL_MS) return;
            told = Date.now();
            onProgress({ received, total });
          },
        });
      }
    },
  };
}
