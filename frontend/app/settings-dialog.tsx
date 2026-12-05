import { Loading } from "./loading";
import { ArrowLeft, ChevronRight, Download, ListTodo, Palette, RefreshCw, TerminalSquare, Upload } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { isDesktop } from "@/lib/config";
import { setGitHubUpdateSettings } from "@/generated/api-client";
import LibraryBackup from "./library-backup";
import { GitHubUpdateSettings } from "./github-update-settings";
import { downloadAppBackup, readAppBackup, type AppSettings } from "./app-backup";
import { libraryNavigation } from "./library-api";
import { mergeSummaryText } from "./skill-merge";
import { Dialog, OperationFeedback, useSkillOperation } from "./skill-ui";
import "./skillhub.css";

export default function SettingsDialog({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
  const [importing, setImporting] = useState(false);
  const [updates, setUpdates] = useState(false);
  const [appearance, setAppearance] = useState(false);
  const [palette, setPalette] = useState(() => document.documentElement.dataset.palette || "original");
  const [returned, setReturned] = useState<"updates" | "import" | "appearance">();
  const [backupSettings, setBackupSettings] = useState<AppSettings>();
  const [restoreSettings, setRestoreSettings] = useState(true);
  const [restoreUpdates, setRestoreUpdates] = useState(false);
  const operation = useSkillOperation();

  return <Dialog title={importing ? "恢复应用备份" : updates ? "GitHub 更新" : appearance ? "外观" : "设置"} className={`settings-dialog${importing || updates || appearance ? " settings-dialog-import" : " settings-dialog-menu"}`} dismissOnBackdrop focusDialog onClose={onClose}>
    {appearance ? <><button type="button" className="skillhub-text-button settings-back" autoFocus onClick={() => { setAppearance(false); setReturned("appearance"); }}><ArrowLeft className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /> 返回设置</button>
      <div className="workspace-preset-picker appearance-setting"><span className="workspace-preset-label">主题方案</span><div className="workspace-preset-grid" role="group" aria-label="主题方案">
        {([ ["original", "经典"], ["codex", "Codex"], ["goland", "GoLand"] ] as const).map(([next, label]) => <button key={next} type="button" aria-pressed={palette === next} onClick={() => {
        setPalette(next);
        document.documentElement.dataset.palette = next;
        try { localStorage.setItem("skillhub-palette", next); } catch { /* Keep the choice for this page. */ }
      }}><span>{label}</span><span className={`appearance-preview appearance-preview-${next}`} aria-hidden="true"><span className="appearance-preview-light" /><span className="appearance-preview-dark" /></span></button>)}</div></div>
      <p className="skillhub-hint">色块依次预览浅色和深色；可通过侧栏切换模式。</p>
    </> : updates ? <><button type="button" className="skillhub-text-button settings-back" autoFocus onClick={() => { setUpdates(false); setReturned("updates"); }}><ArrowLeft className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /> 返回设置</button><GitHubUpdateSettings /></> : importing ? <>
      <button type="button" className="skillhub-text-button settings-back" autoFocus onClick={() => { setImporting(false); setReturned("import"); }}><ArrowLeft className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /> 返回设置</button>
      <label><input type="checkbox" checked={restoreSettings} onChange={(event) => setRestoreSettings(event.target.checked)} /> 恢复工作区列表和主题（替换当前浏览器设置）</label>
      <label><input type="checkbox" checked={restoreUpdates} onChange={(event) => setRestoreUpdates(event.target.checked)} /> 恢复 GitHub 更新全局设置</label>
      <LibraryBackup appBackup prepareFile={async (file) => { const backup = await readAppBackup(file); setBackupSettings(backup.settings); return backup.library; }} onImported={async (result) => {
        let settingsFailed = false;
        if (restoreUpdates && backupSettings?.githubUpdate) {
          try { await setGitHubUpdateSettings(backupSettings.githubUpdate); window.dispatchEvent(new Event("skillhub-update-settings-changed")); } catch { settingsFailed = true; }
        }
        if (restoreSettings && backupSettings) {
          try {
            localStorage.setItem("skillhub-workspaces-v1", JSON.stringify(backupSettings.workspaces));
            if (backupSettings.theme) localStorage.setItem("fino-theme", backupSettings.theme);
            else localStorage.removeItem("fino-theme");
            localStorage.setItem("skillhub-palette", backupSettings.palette ?? "original");
            document.documentElement.dataset.palette = backupSettings.palette ?? "original";
            setPalette(backupSettings.palette ?? "original");
            window.dispatchEvent(new Event("skillhub-settings-restored"));
          } catch { settingsFailed = true; }
        }
        setImporting(false);
        setReturned("import");
        libraryNavigation.revision += 1;
        onImported();
        const stats = `新增 ${result.addedCount ?? 0} 项，合并 ${result.mergedCount ?? 0} 项，跳过 ${result.skippedCount ?? 0} 项。`;
        operation.setNotice(`${stats}${(result.mergedCount ?? 0) > 0 && result.versions ? mergeSummaryText(result.versions) : ""}${settingsFailed ? " 部分设置恢复失败，请在设置中检查。" : ""}`);
      }} />
    </> : <>
      <div className="settings-menu">
        <button type="button" autoFocus={returned === "appearance"} onClick={() => setAppearance(true)}><Palette className="settings-menu-icon" aria-hidden="true" strokeWidth={1.7} />外观<ChevronRight className="settings-menu-chevron" size={16} aria-hidden="true" /></button>
        <button type="button" autoFocus={returned === "updates"} onClick={() => setUpdates(true)}><RefreshCw className="settings-menu-icon" aria-hidden="true" strokeWidth={1.7} />GitHub 更新<ChevronRight className="settings-menu-chevron" size={16} aria-hidden="true" /></button>
        <button type="button" disabled={!!operation.busy} onClick={() => void operation.run("export", async () => {
          await downloadAppBackup();
          operation.setNotice("已发起备份下载。");
        })}>
          {operation.busy === "export" ? <Loading>正在导出…</Loading> : <><Download className="settings-menu-icon" aria-hidden="true" strokeWidth={1.7} />导出应用备份</>}
        </button>
        <button type="button" autoFocus={returned === "import"} disabled={!!operation.busy} onClick={() => { operation.dismiss(); setImporting(true); }}>
          <Upload className="settings-menu-icon" aria-hidden="true" strokeWidth={1.7} />恢复应用备份<ChevronRight className="settings-menu-chevron" size={16} strokeWidth={1.7} aria-hidden="true" />
        </button>
        {!isDesktop && import.meta.env.DEV && <div className="settings-menu-tools">
          <Link to="/console" onClick={onClose}><TerminalSquare className="settings-menu-icon" aria-hidden="true" strokeWidth={1.7} />API Console</Link>
          <Link to="/issues" onClick={onClose}><ListTodo className="settings-menu-icon" aria-hidden="true" strokeWidth={1.7} />Issues</Link>
        </div>}
      </div>
      <OperationFeedback {...operation} floating />
    </>}
  </Dialog>;
}
