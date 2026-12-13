import { ArrowLeft, ChevronRight, Download, Globe, ListTodo, Moon, Palette, RefreshCw, Sun, TerminalSquare } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { setGitHubUpdateSettings } from "@/generated/api-client";
import { isDesktop } from "@/lib/config";
import { downloadAppBackup, readAppBackup, type AppSettings } from "./app-backup";
import { GitHubUpdateSettings } from "./github-update-settings";
import type { GitHubLibraryCheck } from "./use-github-library-check";
import { libraryNavigation } from "./library-api";
import LibraryBackup from "./library-backup";
import { Loading } from "./loading";
import { ProxySettings } from "./proxy-settings";
import { mergeSummaryText } from "./skill-merge";
import { Dialog, OperationFeedback, useSkillOperation } from "./skill-ui";

type Subview = "menu" | "appearance" | "updates" | "proxy" | "backup";

const titles: Record<Subview, string> = {
  menu: "设置",
  appearance: "外观",
  updates: "GitHub 更新",
  proxy: "网络代理",
  backup: "应用与备份",
};

export default function SettingsDialog({ githubCheck, onClose, onImported }: { githubCheck: GitHubLibraryCheck; onClose: () => void; onImported: () => void }) {
  const [subview, setSubview] = useState<Subview>("menu");
  const [returned, setReturned] = useState<Exclude<Subview, "menu">>();
  const [palette, setPalette] = useState(() => {
    const current = document.documentElement.dataset.palette || "original";
    return current === "codex" ? "chatgpt" : current;
  });
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    document.documentElement.dataset.theme === "dark" ? "dark" : "light"
  );
  const [backupSettings, setBackupSettings] = useState<AppSettings>();
  const [restoreAppSettings, setRestoreAppSettings] = useState(true);
  const [defaultLibraryOpen, setDefaultLibraryOpen] = useState(false);
  const [subviewBusy, setSubviewBusy] = useState(false);
  const operation = useSkillOperation();
  const busy = !!operation.busy || subviewBusy;

  function backToMenu(from: Exclude<Subview, "menu">) {
    setSubview("menu");
    setReturned(from);
  }

  return (
    <Dialog
      title={titles[subview]}
      className={`settings-dialog${subview === "menu" ? " settings-dialog-menu" : ` settings-dialog-subview${subview === "appearance" ? " settings-dialog-appearance" : ""}`}`}
      disableClose={busy}
      dismissOnBackdrop
      focusDialog
      onClose={onClose}
    >
      {subview === "appearance" ? (
        <div className="settings-subview">
          <div className="settings-subview-bar">
            <button type="button" className="text-button settings-back" autoFocus onClick={() => backToMenu("appearance")}>
              <ArrowLeft className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /> 返回设置
            </button>
            <button
              type="button"
              className="appearance-theme-toggle"
              aria-label={theme === "dark" ? "切换到浅色模式" : "切换到深色模式"}
              title={theme === "dark" ? "浅色模式" : "深色模式"}
              onClick={() => {
                const next = theme === "dark" ? "light" : "dark";
                setTheme(next);
                document.documentElement.dataset.theme = next;
                try { localStorage.setItem("skillhub-theme", next); } catch { /* Keep the choice for this page. */ }
              }}
            >
              {theme === "dark" ? <Sun size={15} strokeWidth={1.7} aria-hidden="true" /> : <Moon size={15} strokeWidth={1.7} aria-hidden="true" />}
            </button>
          </div>
          {([
            ["常用方案", [
              ["original", "经典"],
              ["chatgpt", "ChatGPT"],
              ["goland", "GoLand"],
            ]],
            ["更多主题", [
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
            ]],
          ] as const).map(([groupLabel, items]) => (
            <div key={groupLabel} className="field-stack">
              <span className="field-label">{groupLabel}</span>
              <div className="appearance-grid" role="group" aria-label={groupLabel}>
                {items.map(([next, label]) => (
                  <button
                    key={next}
                    type="button"
                    aria-pressed={palette === next}
                    onClick={() => {
                      setPalette(next);
                      document.documentElement.dataset.palette = next;
                      try { localStorage.setItem("skillhub-palette", next); } catch { /* Keep the choice for this page. */ }
                    }}
                  >
                    <span className={`appearance-badge appearance-badge-${next}`} aria-hidden="true">Aa</span>
                    <span className="appearance-label">{label}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : subview === "updates" ? (
        <div className="settings-subview">
          <div>
            <button type="button" className="text-button settings-back" autoFocus disabled={busy} onClick={() => backToMenu("updates")}>
              <ArrowLeft className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /> 返回设置
            </button>
          </div>
          <GitHubUpdateSettings check={githubCheck} onBusyChange={setSubviewBusy} />
        </div>
      ) : subview === "proxy" ? (
        <div className="settings-subview">
          <div>
            <button type="button" className="text-button settings-back" autoFocus disabled={busy} onClick={() => backToMenu("proxy")}>
              <ArrowLeft className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /> 返回设置
            </button>
          </div>
          <ProxySettings onBusyChange={setSubviewBusy} />
        </div>
      ) : subview === "backup" ? (
        <div className="settings-subview">
          <div>
            <button type="button" className="text-button settings-back" autoFocus disabled={busy} onClick={() => { setDefaultLibraryOpen(false); backToMenu("backup"); }}>
              <ArrowLeft className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /> 返回设置
            </button>
          </div>
          <div className="settings-section">
            <div className="settings-section-row">
              <div className="settings-section-meta">
                <span className="settings-section-title">内置默认技能库</span>
                <p className="hint">导入或合并随应用内置的精选技能，不影响现有工作区与个人设置。</p>
              </div>
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => {
                  operation.dismiss();
                  setDefaultLibraryOpen((prev) => !prev);
                }}
              >
                {defaultLibraryOpen ? "收起" : "导入内置默认技能库"}
              </button>
            </div>
            {defaultLibraryOpen && (
              <LibraryBackup
                defaultImport
                onBusyChange={setSubviewBusy}
                onImported={(result) => {
                  setDefaultLibraryOpen(false);
                  libraryNavigation.revision += 1;
                  onImported();
                  const stats = `内置默认技能库导入完成：新增 ${result.addedCount ?? 0} 项，合并 ${result.mergedCount ?? 0} 项，跳过 ${result.skippedCount ?? 0} 项。`;
                  operation.setNotice((result.mergedCount ?? 0) > 0 && result.versions ? `${stats}${mergeSummaryText(result.versions)}` : stats);
                }}
              />
            )}
          </div>
          <div className="settings-section">
            <div className="settings-section-row">
              <div className="settings-section-meta">
                <span className="settings-section-title">导出应用备份</span>
                <p className="hint">打包导出全部技能、工作区及应用设置。</p>
              </div>
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => void operation.run("export", async () => {
                  await downloadAppBackup();
                  operation.setNotice("应用备份已开始下载。");
                })}
              >
                {operation.busy === "export" ? <Loading>正在导出…</Loading> : "导出备份"}
              </button>
            </div>
          </div>
          <div className="settings-section">
            <span className="settings-section-title">恢复应用备份</span>
            <label className="checkbox-row">
              <input type="checkbox" checked={restoreAppSettings} disabled={busy} onChange={(event) => setRestoreAppSettings(event.target.checked)} />
              <span>同时覆盖应用设置（工作区、外观与更新配置）</span>
            </label>
            <LibraryBackup
              appBackup
              onBusyChange={setSubviewBusy}
              prepareFile={async (file) => {
                const backup = await readAppBackup(file);
                setBackupSettings(backup.settings);
                return backup.library;
              }}
              onImported={async (result) => {
                let settingsFailed = false;
                if (restoreAppSettings && backupSettings?.githubUpdate) {
                  try {
                    await setGitHubUpdateSettings(backupSettings.githubUpdate);
                    window.dispatchEvent(new Event("skillhub-update-settings-changed"));
                  } catch {
                    settingsFailed = true;
                  }
                }
                if (restoreAppSettings && backupSettings) {
                  try {
                    localStorage.setItem("skillhub-workspaces-v1", JSON.stringify(backupSettings.workspaces));
                    if (backupSettings.theme) localStorage.setItem("fino-theme", backupSettings.theme);
                    else localStorage.removeItem("fino-theme");
                    localStorage.setItem("skillhub-palette", backupSettings.palette ?? "original");
                    document.documentElement.dataset.palette = backupSettings.palette ?? "original";
                    setPalette(backupSettings.palette ?? "original");
                    window.dispatchEvent(new Event("skillhub-settings-restored"));
                  } catch {
                    settingsFailed = true;
                  }
                }
                backToMenu("backup");
                libraryNavigation.revision += 1;
                onImported();
                const stats = `技能库恢复完成：新增 ${result.addedCount ?? 0} 项，合并 ${result.mergedCount ?? 0} 项，跳过 ${result.skippedCount ?? 0} 项。`;
                operation.setNotice(`${stats}${(result.mergedCount ?? 0) > 0 && result.versions ? mergeSummaryText(result.versions) : ""}${settingsFailed ? " 部分设置恢复失败，请在设置中检查。" : ""}`);
              }}
            />
          </div>
          <OperationFeedback {...operation} floating />
        </div>
      ) : (
        <>
          <div className="settings-menu">
            <button type="button" autoFocus={returned === "appearance"} onClick={() => setSubview("appearance")}>
              <Palette className="settings-menu-icon" aria-hidden="true" strokeWidth={1.7} />
              外观
              <ChevronRight className="settings-menu-chevron" size={16} strokeWidth={1.7} aria-hidden="true" />
            </button>
            <button type="button" autoFocus={returned === "updates"} onClick={() => setSubview("updates")}>
              <RefreshCw className="settings-menu-icon" aria-hidden="true" strokeWidth={1.7} />
              GitHub 更新
              <ChevronRight className="settings-menu-chevron" size={16} strokeWidth={1.7} aria-hidden="true" />
            </button>
            <button type="button" autoFocus={returned === "proxy"} onClick={() => setSubview("proxy")}>
              <Globe className="settings-menu-icon" aria-hidden="true" strokeWidth={1.7} />
              网络代理
              <ChevronRight className="settings-menu-chevron" size={16} strokeWidth={1.7} aria-hidden="true" />
            </button>
            <button type="button" autoFocus={returned === "backup"} disabled={busy} onClick={() => { operation.dismiss(); setSubview("backup"); }}>
              <Download className="settings-menu-icon" aria-hidden="true" strokeWidth={1.7} />
              应用与备份
              <ChevronRight className="settings-menu-chevron" size={16} strokeWidth={1.7} aria-hidden="true" />
            </button>
            {!isDesktop && import.meta.env.DEV && (
              <div className="settings-menu-tools">
                <Link to="/console" onClick={onClose}>
                  <TerminalSquare className="settings-menu-icon" aria-hidden="true" strokeWidth={1.7} />
                  API Console
                </Link>
                <Link to="/issues" onClick={onClose}>
                  <ListTodo className="settings-menu-icon" aria-hidden="true" strokeWidth={1.7} />
                  Issues
                </Link>
              </div>
            )}
          </div>
          <OperationFeedback {...operation} floating />
        </>
      )}
    </Dialog>
  );
}
