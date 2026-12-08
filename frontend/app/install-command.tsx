import { useState } from "react";
import { config } from "@/lib/config";
import { getInstallCommand } from "@/generated/api-client";
import { Loading } from "./loading";
import { CopyButton, Failure } from "./skill-ui";

export default function InstallCommand({
  skillId,
  versionId,
  onBusyChange,
}: {
  skillId: string;
  versionId: string;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [command, setCommand] = useState("");
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState("");

  async function generate(global: boolean) {
    setGenerating(true);
    onBusyChange?.(true);
    setCommand("");
    setError("");
    try {
      const result = await getInstallCommand<{ command: string }>({ skillId, versionId, global });
      const base = new URL(config.apiBase || window.location.origin, window.location.origin).origin;
      const quotedBase = "'" + base.replaceAll("'", "'\"'\"'") + "'";
      setCommand(result.command.replace("( ", () => "( SKILLHUB_URL=" + quotedBase + "; "));
    } catch (reason) {
      setError(reason instanceof Error && reason.message ? reason.message : "请稍后重试");
    } finally {
      setGenerating(false);
      onBusyChange?.(false);
    }
  }

  return (
    <div className="form-stack">
      <div className="action-row" role="group" aria-label="安装范围">
        <button type="button" disabled={generating} onClick={() => void generate(false)}>安装到项目</button>
        <button type="button" className="secondary" disabled={generating} onClick={() => void generate(true)}>全局安装</button>
      </div>
      {generating && <p role="status" className="hint"><Loading>正在生成命令…</Loading></p>}
      <Failure error={error ? `无法生成命令：${error}` : ""} />
      {command && (
        <>
          <p className="hint">在本机终端运行。项目级安装请先进入目标项目，重装可能替换同名 Skill。</p>
          <pre className="copy-command" tabIndex={0}><code>{command}</code></pre>
          <div className="dialog-actions">
            <CopyButton value={command} label="复制命令" variant="secondary" errorMessage="复制失败，请手动选择命令" />
          </div>
        </>
      )}
    </div>
  );
}
