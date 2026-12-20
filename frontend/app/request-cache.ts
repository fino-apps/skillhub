type CacheEntry<T> = {
  data: T;
  expiresAt: number;
};

const valueCache = new Map<string, CacheEntry<unknown>>();
const inflightCache = new Map<string, Promise<unknown>>();

export async function cachedFetch<T>(
  key: string,
  fetcher: () => Promise<T>,
  options?: { ttlMs?: number; force?: boolean },
): Promise<T> {
  const ttlMs = options?.ttlMs ?? 30_000;
  const force = options?.force ?? false;

  if (!force) {
    const cached = valueCache.get(key) as CacheEntry<T> | undefined;
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }
    const inflight = inflightCache.get(key) as Promise<T> | undefined;
    if (inflight) {
      return inflight;
    }
  }

  const request = fetcher()
    .then((data) => {
      // A newer refresh or invalidation may have detached this request.
      if (inflightCache.get(key) === request) {
        valueCache.set(key, { data, expiresAt: Date.now() + ttlMs });
      }
      return data;
    })
    .finally(() => {
      if (inflightCache.get(key) === request) {
        inflightCache.delete(key);
      }
    });

  inflightCache.set(key, request);
  return request;
}

export function invalidateCache(prefix?: string) {
  for (const cache of [valueCache, inflightCache]) {
    if (!prefix) {
      cache.clear();
      continue;
    }
    for (const key of cache.keys()) {
      if (key.startsWith(prefix)) cache.delete(key);
    }
  }
}
