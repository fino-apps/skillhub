import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  DEFAULT_LOCALE,
  getLocale,
  LOCALE_CHANGE_EVENT,
  LOCALE_STORAGE_KEY,
  normalizeLocale,
  setLocale as persistLocale,
  translate,
  type Locale,
  type TranslationKey,
  type TranslationParams,
} from "./index";

type I18nContextValue = {
  locale: Locale;
  setLocale: (locale: Locale) => boolean;
  t: (key: TranslationKey, params?: TranslationParams) => string;
};

const defaultValue: I18nContextValue = {
  locale: DEFAULT_LOCALE,
  setLocale: persistLocale,
  t: (key, params) => translate(DEFAULT_LOCALE, key, params),
};

const I18nContext = createContext<I18nContextValue>(defaultValue);

function readPreferredLocale(): Locale {
  try {
    const saved = localStorage.getItem(LOCALE_STORAGE_KEY);
    if (saved) return normalizeLocale(saved);
  } catch {
    // Storage may be unavailable in restricted browsing contexts.
  }
  return getLocale();
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(readPreferredLocale);

  useEffect(() => {
    const sync = () => {
      const next = readPreferredLocale();
      document.documentElement.lang = next;
      setLocaleState(next);
    };
    sync();
    window.addEventListener(LOCALE_CHANGE_EVENT, sync);
    window.addEventListener("skillhub-settings-restored", sync);
    return () => {
      window.removeEventListener(LOCALE_CHANGE_EVENT, sync);
      window.removeEventListener("skillhub-settings-restored", sync);
    };
  }, []);

  const setLocale = useCallback((next: Locale) => {
    const persisted = persistLocale(next);
    setLocaleState(normalizeLocale(next));
    return persisted;
  }, []);

  const t = useCallback(
    (key: TranslationKey, params?: TranslationParams) => translate(locale, key, params),
    [locale],
  );

  const value = useMemo(() => ({ locale, setLocale, t }), [locale, setLocale, t]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}
