import { useState } from "react";
import LibraryBackup, { downloadLibraryBackup } from "./library-backup";
import { libraryNavigation } from "./library-api";
import { mergeSummaryText } from "./skill-merge";
import { Dialog, OperationFeedback, useSkillOperation } from "./skill-ui";
import "./skillhub.css";

export default function SettingsPage() {
  const [importing, setImporting] = useState(false);
  const operation = useSkillOperation();

  return <main className="skillhub-shell">
    <div className="skillhub-heading"><h1>设置</h1></div>
    <section className="settings-section" aria-labelledby="backup-heading">
      <h2 id="backup-heading">备份与恢复</h2>
      <p>导出技能库备份，或预览并导入已有备份。</p>
      <div className="library-actions">
        <button type="button" disabled={!!operation.busy} onClick={() => void operation.run("export", async () => {
          await downloadLibraryBackup();
          operation.setNotice("已发起备份下载。");
        })}>{operation.busy === "export" ? "正在导出备份…" : "导出备份"}</button>
        <button type="button" className="secondary" onClick={() => setImporting(true)}>导入备份</button>
      </div>
      <OperationFeedback {...operation} />
    </section>
    {importing && <Dialog title="导入备份" compact onClose={() => setImporting(false)}>
      <LibraryBackup onImported={(result) => {
        setImporting(false);
        libraryNavigation.revision += 1;
        const stats = `新增 ${result.addedCount ?? 0} 项，合并 ${result.mergedCount ?? 0} 项，跳过 ${result.skippedCount ?? 0} 项。`;
        operation.setNotice((result.mergedCount ?? 0) > 0 && result.versions ? `${stats}${mergeSummaryText(result.versions)}` : stats);
      }} />
    </Dialog>}
  </main>;
}
