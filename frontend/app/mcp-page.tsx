import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { getSkillhubMcp } from "@/generated/api-client";
import { message } from "./library-api";
import { Loading } from "./loading";
import McpConnect, { type McpConnection } from "./mcp-connect";
import McpServers from "./mcp-servers";
import { PageState, LoadError, OperationFeedback, OverlayStack, Tabs, useConfirm } from "./skill-ui";

export default function McpPage() {
  const [params, setParams] = useSearchParams();
  const [mcpSupport, setMcpSupport] = useState<boolean | null>(null);
  const [attempt, setAttempt] = useState(0);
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
    setCapabilityError("");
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
  }, [attempt]);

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

  if (capabilityError) return <main className="page-shell mcp-page">{pageHeading}<LoadError title="无法读取连接设置" error={capabilityError} retry={() => setAttempt((value) => value + 1)} /></main>;
  if (mcpSupport === null) return <main className="page-shell mcp-page">{pageHeading}<p role="status" className="empty-state"><Loading>正在读取连接设置…</Loading></p></main>;
  if (!mcpSupport) {
    return (
      <main className="page-shell mcp-page">
        {pageHeading}
        <PageState title="请在本机连接 AI 助手" description="当前环境不支持远程连接。请打开本机的 skillhub 进行设置，或从技能库直接添加技能。">
          <Link to="/">前往技能库</Link>
          <details className="disclosure"><summary>连接要求</summary>管理 MCP 服务需要将服务绑定到本机回环地址。</details>
        </PageState>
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
