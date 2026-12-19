import { useState } from "react";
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

  function grid(items: typeof palettes[number][], label: string) {
    return (
      <div className="appearance-grid" role="group" aria-label={label}>
        {items.map(([id, name]) => (
          <button key={id} type="button" title={name} aria-pressed={palette === id} onClick={() => apply("palette", id)}>
            <span className={`appearance-badge appearance-badge-${id}`} aria-hidden="true">Aa</span>
            <span className="appearance-label">{name}</span>
          </button>
        ))}
      </div>
    );
  }

  const current = palettes.find(([id]) => id === palette);
  return (
    <>
      <div className="setting-row">
        <span>显示模式</span>
        <SegmentedControl
          label="显示模式"
          value={theme}
          items={[{ value: "light", label: "浅色" }, { value: "dark", label: "深色" }]}
          onChange={(value) => apply("theme", value)}
        />
      </div>
      <div className="field-stack">
        <span className="field-label" aria-live="polite">当前配色 · {current?.[1] ?? "经典"}</span>
        {grid(palettes.slice(0, 3), "常用配色")}
      </div>
      <details className="disclosure">
        <summary>更多配色（{palettes.length - 3}）</summary>
        {grid(palettes.slice(3), "更多配色")}
      </details>
      {temporary && <p role="status" className="hint">无法保存外观偏好，本次更改仅在当前窗口生效。</p>}
    </>
  );
}
