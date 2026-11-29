import { useState } from "react";
import { Link } from "react-router-dom";
import { isDesktop } from "@/lib/config";
import LibraryBackup, { downloadLibraryBackup } from "./library-backup";
import { libraryNavigation } from "./library-api";
import { mergeSummaryText } from "./skill-merge";
import { Dialog, OperationFeedback, useSkillOperation } from "./skill-ui";
import "./skillhub.css";

export default function SettingsDialog({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
  const [importing, setImporting] = useState(false);
  const [returned, setReturned] = useState(false);
  const operation = useSkillOperation();

  return <Dialog title={importing ? "恢复备份" : "设置"} className={`settings-dialog${importing ? " settings-dialog-import" : " settings-dialog-menu"}`} dismissOnBackdrop onClose={onClose}>
    {importing ? <>
      <button type="button" className="skillhub-text-button settings-back" autoFocus onClick={() => { setImporting(false); setReturned(true); }}>← 返回设置</button>
      <LibraryBackup onImported={(result) => {
        setImporting(false);
        setReturned(true);
        libraryNavigation.revision += 1;
        onImported();
        const stats = `新增 ${result.addedCount ?? 0} 项，合并 ${result.mergedCount ?? 0} 项，跳过 ${result.skippedCount ?? 0} 项。`;
        operation.setNotice((result.mergedCount ?? 0) > 0 && result.versions ? `${stats}${mergeSummaryText(result.versions)}` : stats);
      }} />
    </> : <>
      <div className="settings-menu">
        <button type="button" disabled={!!operation.busy} onClick={() => void operation.run("export", async () => {
          await downloadLibraryBackup();
          operation.setNotice("已发起备份下载。");
        })}>
          <svg className="settings-menu-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none"><path d="M12 3v12m-4-4 4 4 4-4M4 17v3h16v-3" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>{operation.busy === "export" ? "正在导出…" : "导出备份"}
        </button>
        <button type="button" autoFocus={returned} disabled={!!operation.busy} onClick={() => { operation.dismiss(); setImporting(true); }}>
          <svg className="settings-menu-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none"><path d="M12 16V4m-4 4 4-4 4 4M4 17v3h16v-3" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></svg>恢复备份<span className="settings-menu-chevron" aria-hidden="true">›</span>
        </button>
        {!isDesktop && import.meta.env.DEV && <div className="settings-menu-tools">
          <Link to="/console" onClick={onClose}><span className="settings-menu-icon" aria-hidden="true">⌘</span>API Console</Link>
          <Link to="/issues" onClick={onClose}><span className="settings-menu-icon" aria-hidden="true">☷</span>Issues</Link>
        </div>}
      </div>
      <OperationFeedback {...operation} />
    </>}
  </Dialog>;
}
