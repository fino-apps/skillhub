import { useState } from "react";
import { SUPPORTED_LOCALES } from "@/i18n";
import { useI18n } from "@/i18n/context";
import type { AppPalette } from "./app-backup";
import { SegmentedControl } from "./skill-ui";

const palettes = [
  ["original", "经典"],
  ["chatgpt", "ChatGPT"],
  ["goland", "GoLand"],
  ["absolutely", "Absolutely"],
  ["ayu", "Ayu"],
  ["catppuccin", "Catppuccin"],
  ["dracula", "Dracula"],
  ["everforest", "Everforest"],
  ["github", "GitHub"],
  ["gruvbox", "Gruvbox"],
  ["linear", "Linear"],
  ["lobster", "Lobster"],
  ["oscurange", "Oscurange"],
  ["raycast", "Raycast"],
  ["rose-pine", "Rose Pine"],
  ["sentry", "Sentry"],
  ["solarized", "Solarized"],
  ["temple", "Temple"],
  ["tokyo-night", "Tokyo Night"],
  ["vercel", "Vercel"],
  ["vscode-plus", "VS Code Plus"],
  ["xcode", "Xcode"],
] as const satisfies readonly [AppPalette, string][];

export function AppearanceSettings() {
  const { locale, setLocale, t } = useI18n();
  const root = document.documentElement;
  const [theme, setTheme] = useState(root.dataset.theme === "dark" ? "dark" : "light");
  const [palette, setPalette] = useState(root.dataset.palette === "codex" ? "chatgpt" : root.dataset.palette || "original");
  const [temporary, setTemporary] = useState(false);

  function apply(key: "theme" | "palette", value: string) {
    root.dataset[key] = value;
    if (key === "theme") setTheme(value);
    else setPalette(value);
    try {
      localStorage.setItem(key === "theme" ? "fino-theme" : "skillhub-palette", value);
      if (key === "theme") window.dispatchEvent(new Event("skillhub-theme-changed"));
    } catch {
      setTemporary(true);
    }
  }

  function paletteName(id: AppPalette, fallback: string) {
    return id === "original" ? t("settings.appearance.paletteOriginal") : fallback;
  }

  function grid(items: typeof palettes[number][], label: string) {
    return (
      <div className="appearance-grid" role="group" aria-label={label}>
        {items.map(([id, rawName]) => {
          const name = paletteName(id, rawName);
          return (
            <button key={id} type="button" title={name} aria-pressed={palette === id} onClick={() => apply("palette", id)}>
              <span className={`appearance-badge appearance-badge-${id}`} aria-hidden="true">Aa</span>
              <span className="appearance-label">{name}</span>
            </button>
          );
        })}
      </div>
    );
  }

  const current = palettes.find(([id]) => id === palette);
  const currentName = current ? paletteName(current[0], current[1]) : t("settings.appearance.paletteOriginal");
  return (
    <>
      <div className="setting-row">
        <span>{t("settings.appearance.language")}</span>
        <SegmentedControl
          label={t("settings.appearance.language")}
          value={locale}
          items={[...SUPPORTED_LOCALES]}
          onChange={(value) => {
            if (!setLocale(value)) setTemporary(true);
          }}
        />
      </div>
      <div className="setting-row">
        <span>{t("settings.appearance.theme")}</span>
        <SegmentedControl
          label={t("settings.appearance.theme")}
          value={theme}
          items={[{ value: "light", label: t("theme.light") }, { value: "dark", label: t("theme.dark") }]}
          onChange={(value) => apply("theme", value)}
        />
      </div>
      <div className="field-stack">
        <span className="field-label" aria-live="polite">{t("settings.appearance.currentPalette", { name: currentName })}</span>
        {grid(palettes.slice(0, 3), t("settings.appearance.commonPalettes"))}
      </div>
      <details className="disclosure">
        <summary>{t("settings.appearance.morePalettes", { count: palettes.length - 3 })}</summary>
        {grid(palettes.slice(3), t("settings.appearance.morePalettesLabel"))}
      </details>
      {temporary && <p role="status" className="hint">{t("settings.appearance.storageHint")}</p>}
    </>
  );
}
