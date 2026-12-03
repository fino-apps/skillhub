import { ArrowLeft, ChevronRight, Download, ListTodo, TerminalSquare, Upload } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { isDesktop } from "@/lib/config";
import LibraryBackup from "./library-backup";
import { downloadAppBackup, readAppBackup, type AppSettings } from "./app-backup";
import { libraryNavigation } from "./library-api";
import { mergeSummaryText } from "./skill-merge";
import { Dialog, OperationFeedback, useSkillOperation } from "./skill-ui";
import "./skillhub.css";

export default function SettingsDialog({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
  const [importing, setImporting] = useState(false);
  const [returned, setReturned] = useState(false);
  const [backupSettings, setBackupSettings] = useState<AppSettings>();
  const [restoreSettings, setRestoreSettings] = useState(true);
  const operation = useSkillOperation();

  return <Dialog title={importing ? "恢复应用备份" : "设置"} className={`settings-dialog${importing ? " settings-dialog-import" : " settings-dialog-menu"}`} dismissOnBackdrop focusDialog onClose={onClose}>
    {importing ? <>
      <button type="button" className="skillhub-text-button settings-back" autoFocus onClick={() => { setImporting(false); setReturned(true); }}><ArrowLeft className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /> 返回设置</button>
      <label><input type="checkbox" checked={restoreSettings} onChange={(event) => setRestoreSettings(event.target.checked)} /> 恢复工作区列表和主题（替换当前浏览器设置）</label>
      <LibraryBackup appBackup prepareFile={async (file) => { const backup = await readAppBackup(file); setBackupSettings(backup.settings); return backup.library; }} onImported={(result) => {
        let settingsFailed = false;
        if (restoreSettings && backupSettings) {
          try {
            localStorage.setItem("skillhub-workspaces-v1", JSON.stringify(backupSettings.workspaces));
            if (backupSettings.theme) localStorage.setItem("fino-theme", backupSettings.theme);
            else localStorage.removeItem("fino-theme");
            window.dispatchEvent(new Event("skillhub-settings-restored"));
          } catch { settingsFailed = true; }
        }
        setImporting(false);
        setReturned(true);
        libraryNavigation.revision += 1;
        onImported();
        const stats = `新增 ${result.addedCount ?? 0} 项，合并 ${result.mergedCount ?? 0} 项，跳过 ${result.skippedCount ?? 0} 项。`;
        operation.setNotice(`${stats}${(result.mergedCount ?? 0) > 0 && result.versions ? mergeSummaryText(result.versions) : ""}${settingsFailed ? " 浏览器设置保存失败，请检查存储权限。" : ""}`);
      }} />
    </> : <>
      <div className="settings-menu">
        <button type="button" disabled={!!operation.busy} onClick={() => void operation.run("export", async () => {
          await downloadAppBackup();
          operation.setNotice("已发起备份下载。");
        })}>
          <Download className="settings-menu-icon" aria-hidden="true" strokeWidth={1.7} />{operation.busy === "export" ? "正在导出…" : "导出应用备份"}
        </button>
        <button type="button" autoFocus={returned} disabled={!!operation.busy} onClick={() => { operation.dismiss(); setImporting(true); }}>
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
