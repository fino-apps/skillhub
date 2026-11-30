import { ArrowLeft, ChevronRight, Download, ListTodo, TerminalSquare, Upload } from "lucide-react";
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

  return <Dialog title={importing ? "恢复备份" : "设置"} className={`settings-dialog${importing ? " settings-dialog-import" : " settings-dialog-menu"}`} dismissOnBackdrop focusDialog onClose={onClose}>
    {importing ? <>
      <button type="button" className="skillhub-text-button settings-back" autoFocus onClick={() => { setImporting(false); setReturned(true); }}><ArrowLeft className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /> 返回设置</button>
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
          <Download className="settings-menu-icon" aria-hidden="true" strokeWidth={1.7} />{operation.busy === "export" ? "正在导出…" : "导出备份"}
        </button>
        <button type="button" autoFocus={returned} disabled={!!operation.busy} onClick={() => { operation.dismiss(); setImporting(true); }}>
          <Upload className="settings-menu-icon" aria-hidden="true" strokeWidth={1.7} />恢复备份<ChevronRight className="settings-menu-chevron" size={16} strokeWidth={1.7} aria-hidden="true" />
        </button>
        {!isDesktop && import.meta.env.DEV && <div className="settings-menu-tools">
          <Link to="/console" onClick={onClose}><TerminalSquare className="settings-menu-icon" aria-hidden="true" strokeWidth={1.7} />API Console</Link>
          <Link to="/issues" onClick={onClose}><ListTodo className="settings-menu-icon" aria-hidden="true" strokeWidth={1.7} />Issues</Link>
        </div>}
      </div>
      <OperationFeedback {...operation} />
    </>}
  </Dialog>;
}
