import fallback from "./discovery-catalog-fallback.json";

export type CatalogItem = { id: string; title: string; description?: string; detail?: string; count?: string };
export type Catalog = { title?: string; items?: CatalogItem[] };
type Entry = { data: Catalog; savedAt: number };

const STORAGE_KEY = "skillhub:discovery-catalog:v1";
export const BUNDLED_DATE = fallback.generatedAt;
export const CATALOG_TTL = 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 120;

function readEntries(): Record<string, Entry> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, Entry> : {};
  } catch {
    return {};
  }
}

export function readCatalog(key: string): Entry | null {
  const entry = readEntries()[key];
  if (!entry || typeof entry.savedAt !== "number" || !entry.data || !Array.isArray(entry.data.items)) return null;
  return entry;
}

export function writeCatalog(key: string, data: Catalog) {
  try {
    const entries = readEntries();
    const recent: [string, Entry][] = [[key, { data, savedAt: Date.now() }], ...Object.entries(entries)
      .filter(([entryKey]) => entryKey !== key)
      .filter(([, entry]) => entry && typeof entry.savedAt === "number")
      .sort((a, b) => b[1].savedAt - a[1].savedAt)
      .slice(0, MAX_ENTRIES - 1)];
    while (recent.length) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(recent)));
        return;
      } catch (error) {
        if (!(error instanceof DOMException) || error.name !== "QuotaExceededError" || recent.length === 1) return;
        recent.length = Math.max(1, Math.ceil(recent.length / 2));
      }
    }
  } catch {
    // The catalog remains usable when browser storage is unavailable.
  }
}

export function bundledCatalog(kind: string, slug: string): Catalog | null {
  if (slug) return null;
  if (kind === "topics") return fallback.topics;
  if (kind === "official") return fallback.official;
  return null;
}
