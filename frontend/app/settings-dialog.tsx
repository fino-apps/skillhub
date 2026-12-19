import { ArrowLeft, BarChart3, ChevronRight, Download, Globe, ListTodo, Moon, Palette, RefreshCw, Sun, TerminalSquare } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { setGitHubUpdateSettings } from "@/generated/api-client";
import { isDesktop } from "@/lib/config";
import { downloadAppBackup, readAppBackup, type AppSettings } from "./app-backup";
import { GitHubUpdateSettings } from "./github-update-settings";
import type { GitHubLibraryCheck } from "./use-github-library-check";
import { libraryNavigation } from "./library-api";
import LibraryBackup, { downloadLibraryBackup } from "./library-backup";
import { Loading } from "./loading";
import { ProxySettings } from "./proxy-settings";
import { mergeSummaryText } from "./skill-merge";
import { Dialog, OperationFeedback, SegmentedControl, useSkillOperation } from "./skill-ui";
import { UsageSettings } from "./usage-settings";

type Subview = "menu" | "appearance" | "updates" | "proxy" | "usage" | "backup";

const titles: Record<Subview, string> = {
  menu: "设置",
  appearance: "外观",
  updates: "技能自动更新",
  proxy: "网络代理",
  usage: "使用统计",
  backup: "备份与恢复",
};

export default function SettingsDialog({ githubCheck, initialSubview = "menu", onClose, onImported }: { githubCheck: GitHubLibraryCheck; initialSubview?: Subview; onClose: () => void; onImported: () => void }) {
  const [subview, setSubview] = useState<Subview>(initialSubview);
  const [returned, setReturned] = useState<Exclude<Subview, "menu">>();
  const [palette, setPalette] = useState(() => {
    const current = document.documentElement.dataset.palette || "original";
    return current === "codex" ? "chatgpt" : current;
  });
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    document.documentElement.dataset.theme === "dark" ? "dark" : "light"
  );
  const [backupMode, setBackupMode] = useState<"library" | "app">(initialSubview === "backup" ? "library" : "app");
  const appBackup = backupMode === "app";
  const [backupSettings, setBackupSettings] = useState<AppSettings>();
  const [restoreAppSettings, setRestoreAppSettings] = useState(false);
  const [subviewBusy, setSubviewBusy] = useState(false);
  const [usageExclusions, setUsageExclusions] = useState(false);
  const operation = useSkillOperation();
  const busy = !!operation.busy || subviewBusy;

  function backToMenu(from: Exclude<Subview, "menu">) {
    setSubview("menu");
    setReturned(from);
  }

  return (
    <Dialog
      title={subview === "usage" && usageExclusions ? "已排除的目录" : titles[subview]}
      className={`settings-dialog${subview === "menu" ? " settings-dialog-menu" : ` settings-dialog-subview settings-dialog-${subview}`}`}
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
                try {
                  localStorage.setItem("fino-theme", next);
                  window.dispatchEvent(new Event("skillhub-theme-changed"));
                } catch { /* Keep the choice for this page. */ }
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
      ) : subview === "usage" ? (
        <div className="settings-subview">
          <div>
            <button key={usageExclusions ? "exclusions" : "usage"} type="button" className="text-button settings-back" autoFocus disabled={busy} onClick={() => {
              if (usageExclusions) {
                setUsageExclusions(false);
              } else {
                backToMenu("usage");
              }
            }}>
              <ArrowLeft className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /> {usageExclusions ? "返回使用统计" : "返回设置"}
            </button>
          </div>
          <UsageSettings onBusyChange={setSubviewBusy} showExclusions={usageExclusions} onShowExclusions={() => setUsageExclusions(true)} />
        </div>
      ) : subview === "backup" ? (
        <div className="settings-subview">
          <div>
            <button type="button" className="text-button settings-back" autoFocus disabled={busy} onClick={() => backToMenu("backup")}>
              <ArrowLeft className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /> 返回设置
            </button>
          </div>
          <SegmentedControl
            label="备份范围"
            value={backupMode}
            disabled={busy}
            items={[{ value: "library", label: "仅技能库" }, { value: "app", label: "应用迁移" }]}
            onChange={(mode) => {
              operation.dismiss();
              setBackupMode(mode);
              setBackupSettings(undefined);
              setRestoreAppSettings(false);
            }}
          />
          <div className="settings-section">
            <div className="settings-section-row">
              <div className="settings-section-meta">
                <span className="settings-section-title">{appBackup ? "换电脑或恢复应用" : "备份技能与版本"}</span>
                <p className="hint">{appBackup ? "包含技能库、工作区位置与关联、外观和技能更新设置。" : "包含技能、版本与整理信息，不改变应用设置。"}</p>
              </div>
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => void operation.run("export", async () => {
                  await (appBackup ? downloadAppBackup() : downloadLibraryBackup());
                  operation.setNotice("备份已开始下载。");
                })}
              >
                {operation.busy === "export" ? <Loading>正在导出…</Loading> : "导出备份"}
              </button>
            </div>
            <p className="hint">不含项目文件、更新记录、回收站、使用统计和助手连接配置。</p>
          </div>
          <div className="settings-section">
            <span className="settings-section-title">从备份恢复</span>
            <LibraryBackup
              key={backupMode}
              appBackup={appBackup}
              onBusyChange={setSubviewBusy}
              prepareFile={appBackup ? async (file) => {
                setRestoreAppSettings(false);
                const backup = await readAppBackup(file);
                setBackupSettings(backup.settings);
                return backup.library;
              } : undefined}
              previewOptions={appBackup && backupSettings && (
                <>
                  <label className="checkbox-row">
                    <input type="checkbox" checked={restoreAppSettings} disabled={busy} onChange={(event) => setRestoreAppSettings(event.target.checked)} />
                    <span>替换本机工作区列表、外观和技能更新设置</span>
                  </label>
                  <details className="disclosure">
                    <summary>查看备份中的工作区（{backupSettings.workspaces.items.length}）</summary>
                    {backupSettings.workspaces.items.map((item) => <p className="hint" key={item.id}>{item.name} · {item.path || "本机共享位置"}</p>)}
                  </details>
                  <p className="hint">恢复时会补充缺失的技能关联。{restoreAppSettings ? "原工作区列表会被替换，原文件不受影响。" : "保留本机工作区列表与设置。"}</p>
                </>
              )}
              onImported={async (result) => {
                let settingsFailed = false;
                if (appBackup && restoreAppSettings && backupSettings?.githubUpdate) {
                  try {
                    await setGitHubUpdateSettings(backupSettings.githubUpdate);
                    window.dispatchEvent(new Event("skillhub-update-settings-changed"));
                  } catch {
                    settingsFailed = true;
                  }
                }
                if (appBackup && restoreAppSettings && backupSettings) {
                  try {
                    localStorage.setItem("skillhub-workspaces-v1", JSON.stringify(backupSettings.workspaces));
                    if (backupSettings.theme) localStorage.setItem("fino-theme", backupSettings.theme);
                    else localStorage.removeItem("fino-theme");
                    localStorage.setItem("skillhub-palette", backupSettings.palette ?? "original");
                    document.documentElement.dataset.palette = backupSettings.palette ?? "original";
                    setPalette(backupSettings.palette ?? "original");
                    window.dispatchEvent(new Event("skillhub-settings-restored"));
                    setTheme(document.documentElement.dataset.theme === "dark" ? "dark" : "light");
                  } catch {
                    settingsFailed = true;
                  }
                }
                setRestoreAppSettings(false);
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
              技能自动更新
              <ChevronRight className="settings-menu-chevron" size={16} strokeWidth={1.7} aria-hidden="true" />
            </button>
            <button type="button" autoFocus={returned === "proxy"} onClick={() => setSubview("proxy")}>
              <Globe className="settings-menu-icon" aria-hidden="true" strokeWidth={1.7} />
              网络代理
              <ChevronRight className="settings-menu-chevron" size={16} strokeWidth={1.7} aria-hidden="true" />
            </button>
            <button type="button" autoFocus={returned === "usage"} onClick={() => setSubview("usage")}>
              <BarChart3 className="settings-menu-icon" aria-hidden="true" strokeWidth={1.7} />
              使用统计
              <ChevronRight className="settings-menu-chevron" size={16} strokeWidth={1.7} aria-hidden="true" />
            </button>
            <button type="button" autoFocus={returned === "backup"} disabled={busy} onClick={() => { operation.dismiss(); setSubview("backup"); }}>
              <Download className="settings-menu-icon" aria-hidden="true" strokeWidth={1.7} />
              备份与恢复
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
