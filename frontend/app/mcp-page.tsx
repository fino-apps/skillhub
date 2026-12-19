import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { getSkillhubMcp } from "@/generated/api-client";
import { message } from "./library-api";
import { Loading } from "./loading";
import McpConnect, { type McpConnection } from "./mcp-connect";
import McpServers from "./mcp-servers";
import { Failure, OperationFeedback, OverlayStack, Tabs, useConfirm } from "./skill-ui";

export default function McpPage() {
  const [params, setParams] = useSearchParams();
  const [mcpSupport, setMcpSupport] = useState<boolean | null>(null);
  const [capabilityError, setCapabilityError] = useState("");
  const [initialConnection, setInitialConnection] = useState<McpConnection | null>(null);
  const [syncAvailable, setSyncAvailable] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const { confirm, dialog: confirmDialog } = useConfirm();

  const view: "skillhub" | "servers" = params.get("tab") === "servers" ? "servers" : "skillhub";

  useEffect(() => {
    if (!notice || error) return;
    const timer = window.setTimeout(() => setNotice(""), 4000);
    return () => window.clearTimeout(timer);
  }, [notice, error]);

  useEffect(() => {
    const controller = new AbortController();
    void getSkillhubMcp<Partial<McpConnection> & { supported?: boolean; syncAvailable?: boolean }>({}, { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      setMcpSupport(!!result.supported);
      if (result.supported && result.port) {
        setInitialConnection({
          enabled: !!result.enabled,
          running: !!result.running,
          port: result.port,
          token: result.token ?? "",
          error: result.error,
          configStatus: result.configStatus,
          connectedClients: result.connectedClients ?? [],
        });
      }
      setSyncAvailable(!!result.syncAvailable);
    }).catch((err) => {
      if (!controller.signal.aborted) setCapabilityError(message(err));
    });
    return () => controller.abort();
  }, []);

  function setView(next: "skillhub" | "servers") {
    const updated = new URLSearchParams(params);
    if (next === "servers") updated.set("tab", "servers");
    else updated.delete("tab");
    setParams(updated, { replace: true });
  }

  const pageHeading = (
    <div className="page-detail-heading">
      <div>
        <div className="page-toolbar"><h1 className="page-heading">连接 AI 助手</h1></div>
        <p className="detail-purpose">{view === "servers" ? "管理其他本机和远程 MCP 服务。" : "让助手搜索技能库、提交项目推荐。只想安装技能？可以直接从技能库添加。"}</p>
      </div>
    </div>
  );

  if (capabilityError) return <main className="page-shell mcp-page">{pageHeading}<Failure error={`无法读取 MCP 能力：${capabilityError}`} /></main>;
  if (mcpSupport === null) return <main className="page-shell mcp-page">{pageHeading}<p role="status" className="empty-state"><Loading>正在读取 MCP 能力…</Loading></p></main>;
  if (!mcpSupport) {
    return (
      <main className="page-shell mcp-page">
        {pageHeading}
        <div className="empty-state"><strong>MCP 管理暂不可用</strong><p>当前服务未绑定本机回环地址，远程部署的 MCP 接入尚未支持。</p></div>
      </main>
    );
  }

  return (
    <main className="page-shell mcp-page">
      {pageHeading}
      <Tabs
        label="MCP 服务"
        value={view}
        items={[{ value: "skillhub", label: "连接技能库" }, { value: "servers", label: "其他 MCP 服务" }]}
        onChange={setView}
      />

      {(error || notice) && (
        <OverlayStack>
          <OperationFeedback error={error} notice={notice} floating dismiss={() => { setError(""); setNotice(""); }} />
        </OverlayStack>
      )}

      <div hidden={view !== "skillhub"}>
        <McpConnect initialConnection={initialConnection} confirm={confirm} onError={setError} onNotice={setNotice} />
      </div>

      <div hidden={view !== "servers"}>
        <McpServers syncAvailable={syncAvailable} confirm={confirm} onError={setError} onNotice={setNotice} />
      </div>

      {confirmDialog}
    </main>
  );
}
