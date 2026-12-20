type CacheEntry<T> = {
  data: T;
  expiresAt: number;
};

const valueCache = new Map<string, CacheEntry<unknown>>();
const inflightCache = new Map<string, Promise<unknown>>();
const MAX_CACHE_ENTRIES = 100;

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
      valueCache.delete(key);
      valueCache.set(key, cached);
      return cached.data;
    }
    if (cached) valueCache.delete(key);
    const inflight = inflightCache.get(key) as Promise<T> | undefined;
    if (inflight) {
      return inflight;
    }
  }

  const request = fetcher()
    .then((data) => {
      // A newer refresh or invalidation may have detached this request.
      if (inflightCache.get(key) === request) {
        valueCache.delete(key);
        valueCache.set(key, { data, expiresAt: Date.now() + ttlMs });
        if (valueCache.size > MAX_CACHE_ENTRIES) {
          valueCache.delete(valueCache.keys().next().value!);
        }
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
