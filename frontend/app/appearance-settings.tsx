import { ChevronRight, Moon, Sun } from "lucide-react";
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

  const featuredBase = ["original", "chatgpt", "goland"] as const;
  const current = palettes.find(([id]) => id === palette);
  const currentName = current ? paletteName(current[0], current[1]) : t("settings.appearance.paletteOriginal");
  const fourthId: AppPalette = current && !featuredBase.includes(current[0] as typeof featuredBase[number])
    ? current[0]
    : "github";
  const featuredIds = new Set<AppPalette>([...featuredBase, fourthId]);
  const featured = palettes.filter(([id]) => featuredIds.has(id));
  const more = palettes.filter(([id]) => !featuredIds.has(id));

  return (
    <>
      <div className="appearance-controls">
        <div className="appearance-control">
          <span className="appearance-control-label">{t("settings.appearance.language")}</span>
          <SegmentedControl
            className="appearance-segmented"
            label={t("settings.appearance.language")}
            value={locale}
            items={[...SUPPORTED_LOCALES]}
            onChange={(value) => {
              if (!setLocale(value)) setTemporary(true);
            }}
          />
        </div>
        <div className="appearance-control">
          <span className="appearance-control-label">{t("settings.appearance.theme")}</span>
          <SegmentedControl
            className="appearance-segmented"
            label={t("settings.appearance.theme")}
            value={theme}
            items={[
              { value: "light", label: t("theme.light"), icon: <Sun size={13} strokeWidth={1.7} aria-hidden="true" /> },
              { value: "dark", label: t("theme.dark"), icon: <Moon size={13} strokeWidth={1.7} aria-hidden="true" /> },
            ]}
            onChange={(value) => apply("theme", value)}
          />
        </div>
      </div>
      <div className="appearance-section">
        <span className="appearance-section-label" aria-live="polite">{t("settings.appearance.currentPalette", { name: currentName })}</span>
        {grid(featured, t("settings.appearance.commonPalettes"))}
        <details className="disclosure appearance-disclosure">
          <summary>
            <ChevronRight className="appearance-disclosure-icon" size={14} strokeWidth={1.7} aria-hidden="true" />
            <span>{t("settings.appearance.morePalettes", { count: more.length })}</span>
          </summary>
          {grid(more, t("settings.appearance.morePalettesLabel"))}
        </details>
      </div>
      {temporary && <p role="status" className="hint">{t("settings.appearance.storageHint")}</p>}
    </>
  );
}
