const CONCURRENCY = 2;
const CACHE_LIMIT = 40;
const RETRY_DELAYS_MS = [1_000, 3_000];

type Options = {
  concurrency?: number;
  cacheLimit?: number;
  retryDelaysMs?: number[];
  wait?: (ms: number) => Promise<void>;
};

/**
 * Fetches images from the Mac a couple at a time. Every reply is decrypted on
 * the JS thread, so a reply full of images must not arrive as one burst. Each
 * image is fetched once, retries on its own, and keeps its queue slot only
 * while a request is in flight. A failed image is forgotten so the next view
 * can try again.
 */
export function createImageLoader<T>({
  concurrency = CONCURRENCY,
  cacheLimit = CACHE_LIMIT,
  retryDelaysMs = RETRY_DELAYS_MS,
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}: Options = {}) {
  const images = new Map<string, Promise<T>>();
  const queue: (() => void)[] = [];
  let running = 0;

  function next() {
    while (running < concurrency && queue.length) {
      running += 1;
      queue.shift()!();
    }
  }

  function inTurn(request: () => Promise<T>) {
    return new Promise<T>((resolve, reject) => {
      queue.push(() => {
        request().then(resolve, reject).finally(() => {
          running -= 1;
          next();
        });
      });
      next();
    });
  }

  async function withRetries(request: () => Promise<T>) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await inTurn(request);
      } catch (failure) {
        if (attempt >= retryDelaysMs.length) throw failure;
        await wait(retryDelaysMs[attempt]);
      }
    }
  }

  return {
    load(key: string, request: () => Promise<T>) {
      let image = images.get(key);
      if (!image) {
        image = withRetries(request);
        image.catch(() => images.delete(key));
        images.set(key, image);
        if (images.size > cacheLimit) images.delete(images.keys().next().value!);
      }
      return image;
    },
  };
}
