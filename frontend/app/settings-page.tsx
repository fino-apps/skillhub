import { useState } from "react";
import { Link } from "react-router-dom";
import { isDesktop } from "@/lib/config";
import LibraryBackup, { downloadLibraryBackup } from "./library-backup";
import { libraryNavigation } from "./library-api";
import { mergeSummaryText } from "./skill-merge";
import { Dialog, OperationFeedback, useSkillOperation } from "./skill-ui";
import "./skillhub.css";

export default function SettingsPage() {
  const [importing, setImporting] = useState(false);
  const operation = useSkillOperation();

  return <main className="skillhub-shell settings-shell">
    <div className="skillhub-heading settings-heading"><h1>设置</h1></div>
    <section className="settings-section" aria-labelledby="backup-heading">
      <h2 id="backup-heading">备份与恢复</h2>
      <div className="settings-list">
        <div className="settings-row">
          <div className="settings-row-copy"><h3>导出备份</h3><p>将技能库及已保存版本导出为 ZIP 文件。</p></div>
          <button type="button" className="secondary" disabled={!!operation.busy} onClick={() => void operation.run("export", async () => {
            await downloadLibraryBackup();
            operation.setNotice("已发起备份下载。");
          })}>{operation.busy === "export" ? "正在导出…" : "导出备份"}</button>
        </div>
        <div className="settings-row">
          <div className="settings-row-copy"><h3>恢复备份</h3><p>选择备份后可先预览，再处理重复条目。</p></div>
          <button type="button" className="secondary" onClick={() => { operation.dismiss(); setImporting(true); }}>恢复备份</button>
        </div>
      </div>
      <OperationFeedback {...operation} />
    </section>
    {!isDesktop && import.meta.env.DEV && <section className="settings-section" aria-labelledby="developer-heading">
      <h2 id="developer-heading">开发者工具</h2>
      <div className="settings-tool-list">
        <Link to="/console" className="settings-tool-link">
          <span><strong>API Console</strong><small>查看接口并发送请求</small></span><span aria-hidden="true">›</span>
        </Link>
        <Link to="/issues" className="settings-tool-link">
          <span><strong>Issues</strong><small>查看和维护项目工作项</small></span><span aria-hidden="true">›</span>
        </Link>
      </div>
    </section>}
    {importing && <Dialog title="恢复备份" compact onClose={() => setImporting(false)}>
      <LibraryBackup onImported={(result) => {
        setImporting(false);
        libraryNavigation.revision += 1;
        const stats = `新增 ${result.addedCount ?? 0} 项，合并 ${result.mergedCount ?? 0} 项，跳过 ${result.skippedCount ?? 0} 项。`;
        operation.setNotice((result.mergedCount ?? 0) > 0 && result.versions ? `${stats}${mergeSummaryText(result.versions)}` : stats);
      }} />
    </Dialog>}
  </main>;
}
