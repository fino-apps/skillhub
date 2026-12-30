import enUS from "./locales/en-US.json";
import zhCN from "./locales/zh-CN.json";

export type Locale = "zh-CN" | "en-US";
export type TranslationKey = keyof typeof zhCN;
export type TranslationParams = Record<string, string | number>;

export const DEFAULT_LOCALE: Locale = "zh-CN";
export const LOCALE_STORAGE_KEY = "skillhub-locale";
export const LOCALE_CHANGE_EVENT = "skillhub-locale-changed";

export const SUPPORTED_LOCALES: readonly { value: Locale; label: string }[] = [
  { value: "zh-CN", label: "中文" },
  { value: "en-US", label: "English" },
];

const catalogs: Record<Locale, Record<TranslationKey, string>> = {
  "zh-CN": zhCN,
  "en-US": enUS,
};

export function normalizeLocale(raw?: string | null): Locale {
  if (!raw) return DEFAULT_LOCALE;
  const lower = raw.trim().toLowerCase();
  if (lower === "en" || lower.startsWith("en-")) return "en-US";
  if (lower === "zh" || lower.startsWith("zh-")) return "zh-CN";
  return DEFAULT_LOCALE;
}

export function getLocale(): Locale {
  if (typeof document !== "undefined" && document.documentElement.lang) {
    return normalizeLocale(document.documentElement.lang);
  }
  try {
    return normalizeLocale(localStorage.getItem(LOCALE_STORAGE_KEY));
  } catch {
    return DEFAULT_LOCALE;
  }
}

export function setLocale(locale: Locale): boolean {
  const normalized = normalizeLocale(locale);
  if (typeof document !== "undefined") {
    document.documentElement.lang = normalized;
  }
  let persisted = true;
  try {
    localStorage.setItem(LOCALE_STORAGE_KEY, normalized);
  } catch {
    persisted = false;
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(LOCALE_CHANGE_EVENT));
  }
  return persisted;
}

export function formatMessage(template: string, params?: TranslationParams): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match,
  );
}

export function translate(locale: Locale, key: TranslationKey, params?: TranslationParams): string {
  const catalog = catalogs[locale] ?? catalogs[DEFAULT_LOCALE];
  const template = catalog[key] ?? catalogs[DEFAULT_LOCALE][key] ?? key;
  return formatMessage(template, params);
}

export function t(key: TranslationKey, params?: TranslationParams): string {
  return translate(getLocale(), key, params);
}
