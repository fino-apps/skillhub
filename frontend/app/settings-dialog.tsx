import { ArrowLeft, BarChart3, ChevronRight, Download, Globe, Info, ListTodo, Palette, RefreshCw, TerminalSquare } from "lucide-react";
import { useCallback, useState } from "react";
import { Link } from "react-router-dom";
import { setGitHubUpdateSettings } from "@/generated/api-client";
import { isDesktop } from "@/lib/config";
import { AboutSettings } from "./about-settings";
import { AppearanceSettings } from "./appearance-settings";
import { downloadAppBackup, readAppBackup, type AppSettings } from "./app-backup";
import { GitHubUpdateSettings } from "./github-update-settings";
import type { GitHubLibraryCheck } from "./use-github-library-check";
import { formatVersionLabel, type AppUpdateState } from "./use-app-update";
import LibraryBackup, { downloadLibraryBackup } from "./library-backup";
import { Loading } from "./loading";
import { ProxySettings } from "./proxy-settings";
import { mergeSummaryText } from "./skill-merge";
import { Dialog, OperationFeedback, OverlayStack, SegmentedControl, useSkillOperation } from "./skill-ui";
import { UsageSettings } from "./usage-settings";

type Subview = "menu" | "appearance" | "updates" | "proxy" | "usage" | "backup" | "about";

const titles: Record<Subview, string> = {
  menu: "设置",
  appearance: "外观",
  updates: "技能更新",
  proxy: "网络连接",
  usage: "统计设置",
  backup: "备份与恢复",
  about: "关于与更新",
};

const preferences = [
  ["appearance", Palette, "显示模式与配色"],
  ["updates", RefreshCw, "检查并保存新版本"],
  ["usage", BarChart3, "选择要统计的助手"],
  ["backup", Download, "导出技能或迁移应用"],
  ["proxy", Globe, "代理设置与连接测试"],
  ["about", Info, "版本号与软件更新"],
] as const;

export default function SettingsDialog({ appUpdate, githubCheck, initialSubview = "menu", onClose, onImported }: { appUpdate: AppUpdateState; githubCheck: GitHubLibraryCheck; initialSubview?: Subview; onClose: () => void; onImported: () => void }) {
  const [subview, setSubview] = useState<Subview>(initialSubview);
  const [returned, setReturned] = useState<Exclude<Subview, "menu">>();
  const [backupMode, setBackupMode] = useState<"library" | "app">(initialSubview === "backup" ? "library" : "app");
  const appBackup = backupMode === "app";
  const [backupSettings, setBackupSettings] = useState<AppSettings>();
  const [restoreAppSettings, setRestoreAppSettings] = useState(false);
  const [subviewBusy, setSubviewBusy] = useState(false);
  const [usageExclusions, setUsageExclusions] = useState(false);
  const operation = useSkillOperation();
  const busy = !!operation.busy || subviewBusy;
  const feedbackError = operation.error || (subview === "updates" ? githubCheck.error : "");
  const showFeedback = useCallback((next: { error?: string; notice?: string }) => {
    operation.setError(next.error ?? "");
    operation.setNotice(next.notice ?? "");
  }, [operation.setError, operation.setNotice]);

  function dismissFeedback() {
    operation.dismiss();
    if (subview === "updates") githubCheck.dismissError();
  }

  function back() {
    operation.dismiss();
    if (usageExclusions) setUsageExclusions(false);
    else if (subview !== "menu") {
      setReturned(subview);
      setSubview("menu");
    }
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
      {subview !== "menu" ? (
        <div className="settings-subview">
          <div>
            <button key={usageExclusions ? "exclusions" : subview} type="button" className="text-button settings-back" autoFocus disabled={busy} onClick={back}>
              <ArrowLeft className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /> {usageExclusions ? "返回统计设置" : "返回设置"}
            </button>
          </div>
          {subview === "appearance" && <AppearanceSettings />}
          {subview === "updates" && <GitHubUpdateSettings check={githubCheck} onBusyChange={setSubviewBusy} onFeedback={showFeedback} />}
          {subview === "proxy" && <ProxySettings onBusyChange={setSubviewBusy} onFeedback={showFeedback} />}
          {subview === "usage" && <UsageSettings onBusyChange={setSubviewBusy} onFeedback={showFeedback} showExclusions={usageExclusions} onShowExclusions={() => setUsageExclusions(true)} />}
          {subview === "about" && <AboutSettings appUpdate={appUpdate} onBusyChange={setSubviewBusy} />}
          {subview === "backup" && (
            <>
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
                        window.dispatchEvent(new Event("skillhub-settings-restored"));
                      } catch {
                        settingsFailed = true;
                      }
                    }
                    setRestoreAppSettings(false);
                    back();
                    onImported();
                    const stats = `技能库恢复完成：新增 ${result.addedCount ?? 0} 项，合并 ${result.mergedCount ?? 0} 项，跳过 ${result.skippedCount ?? 0} 项。`;
                    operation.setNotice(`${stats}${(result.mergedCount ?? 0) > 0 && result.versions ? mergeSummaryText(result.versions) : ""}${settingsFailed ? " 部分设置恢复失败，请在设置中检查。" : ""}`);
                  }}
                />
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="settings-menu">
            {preferences.map(([key, Icon, description]) => {
              const versionLabel = key === "about" ? formatVersionLabel(appUpdate.info?.version) : "";
              const latestLabel = key === "about" ? formatVersionLabel(appUpdate.update?.latestVersion) : "";
              const hintText = key === "about"
                ? appUpdate.hasVisibleUpdate && latestLabel
                  ? `发现新版本 ${latestLabel}（当前 ${versionLabel || "—"}）`
                  : versionLabel ? `当前版本 ${versionLabel}` : description
                : description;

              return (
                <button
                  key={key}
                  type="button"
                  aria-label={titles[key]}
                  aria-describedby={`settings-${key}-hint`}
                  autoFocus={returned === key}
                  disabled={busy}
                  onClick={() => {
                    operation.dismiss();
                    setSubview(key);
                  }}
                >
                  <span className="settings-menu-icon-wrap">
                    <Icon className="settings-menu-icon" aria-hidden="true" strokeWidth={1.7} />
                    {key === "about" && appUpdate.hasVisibleUpdate && <span className="update-dot" aria-hidden="true" />}
                  </span>
                  <span>
                    <span>{titles[key]}</span>
                    <small id={`settings-${key}-hint`}>{hintText}</small>
                  </span>
                  <ChevronRight className="settings-menu-chevron" size={16} strokeWidth={1.7} aria-hidden="true" />
                </button>
              );
            })}
            {!isDesktop && import.meta.env.DEV && (
              <details className="settings-menu-tools disclosure">
                <summary>开发者工具</summary>
                <Link to="/console" onClick={onClose}>
                  <TerminalSquare className="settings-menu-icon" aria-hidden="true" strokeWidth={1.7} />
                  API Console
                </Link>
                <Link to="/issues" onClick={onClose}>
                  <ListTodo className="settings-menu-icon" aria-hidden="true" strokeWidth={1.7} />
                  Issues
                </Link>
              </details>
            )}
          </div>
      )}
      <OverlayStack>
        <OperationFeedback error={feedbackError} notice={operation.notice} savedPath={operation.savedPath} floating dismiss={dismissFeedback} />
      </OverlayStack>
    </Dialog>
  );
}
