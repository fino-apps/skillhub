import { Info, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { applyMcpSync, deleteMcpServer, deleteMcpSyncBackup, getMcpAccess, getSkillhubMcp, importMcpCandidate, keepMcpSyncConflict, listMcpServers, listMcpSyncHistory, previewMcpSync, restoreMcpSync, saveMcpServer, scanMcpClients, setMcpAccess, setSkillhubMcp, testMcpServer, testSkillhubMcp } from "@/generated/api-client";
import { message } from "./library-api";
import { Loading } from "./loading";
import { CopyButton, Dialog, Failure, Menu, OperationFeedback, OverlayStack, SearchInput, Tabs, useConfirm } from "./skill-ui";

type Server = { id: string; name: string; transport: string; command?: string; args?: string[]; url?: string; description?: string; envNames?: string[]; headerNames?: string[] };
type Variable = { name: string; value?: string; saved?: boolean };
type Draft = { id: string; name: string; transport: string; command: string; args: string; url: string; description: string; variables: Variable[] };
type TestResult = { id: string; status: string; testedAt: Date; tools?: { name: string; description?: string }[] };
type Candidate = { token?: string; name: string; transport?: string; command?: string; url?: string; argCount?: number; envNames?: string[]; headerNames?: string[]; unsupported?: string[] };
type Source = { client: string; path: string; status: string; candidates?: Candidate[] };
type SyncTarget = { client: string; path: string; status: string; changedFields?: string[]; backupDirectory?: string };
type SyncPlan = { server: Server; remove: boolean; token?: string; targets: SyncTarget[]; results?: { client: string; status: string; operationId?: string }[] };
type SyncHistory = { server: Server; operations: { client: string; path: string; status: string; operationId: string; createTime?: string; backupAvailable?: boolean; restoreAvailable?: boolean }[]; nextBeforeOperationId?: string };
type McpConnection = { enabled: boolean; running: boolean; port: number; token: string; error?: string; codexConfigStatus?: string };

const codexConfigLabels: Record<string, string> = {
  match: "配置匹配；在新 Codex 会话中使用。",
  missing: "尚未配置；请复制配置并加入配置文件。",
  mismatch: "配置不匹配；请用复制的配置更新同名条目。",
  invalid: "配置格式无效；请检查 Codex 配置文件。",
  unreadable: "无法读取配置；请检查文件路径和权限。",
  unsupported: "配置包含无法检查的设置；请手动检查。",
  unavailable: "无法检查配置，请刷新状态后重试。",
};
const syncLabels: Record<string, string> = {
  add: "新增", update: "更新", remove: "移除已管理配置", unchanged: "无需更改",
  takeover: "接管并写入", unmanaged: "已有同名配置，尚未接管", modified: "客户端配置已被修改",
  conflict: "配置归属冲突", unavailable: "路径不可用", unsupported: "格式或字段不支持安全修改",
  recovery_required: "存在待处理的恢复冲突", backup_full: "备份已达到 500 份，请在同步记录中清理",
  complete: "操作成功", failed: "操作失败",
};
const syncFields: Record<string, string> = { command: "命令", args: "参数", url: "服务地址", env: "环境变量", headers: "请求头" };
const unsupportedLabels: Record<string, string> = {
  env_http_headers: "通过环境变量读取请求头", env_vars: "继承指定环境变量", startup_timeout_sec: "自定义启动超时",
  transport: "连接类型", "transport fields": "连接配置", args: "命令参数", url: "服务地址",
};
const emptyDraft = (): Draft => ({ id: "", name: "", transport: "stdio", command: "", args: "", url: "", description: "", variables: [] });

export default function McpPage() {
  const [params, setParams] = useSearchParams();
  const [servers, setServers] = useState<Server[]>([]);
  const [keyword, setKeyword] = useState("");
  const [selectedServerId, setSelectedServerId] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [sources, setSources] = useState<Source[] | null>(null);
  const [mcpConnection, setMcpConnection] = useState<McpConnection | null>(null);
  const [mcpPort, setMcpPort] = useState(31201);
  const [mcpSupport, setMcpSupport] = useState<boolean | null>(null);
  const [capabilityError, setCapabilityError] = useState("");
  const [codexDirectory, setCodexDirectory] = useState("");
  const [checkedDirectory, setCheckedDirectory] = useState("");
  const [configCheckError, setConfigCheckError] = useState("");
  const [refreshingCodex, setRefreshingCodex] = useState(false);
  const [refreshCount, setRefreshCount] = useState(0);
  const [connectionCheck, setConnectionCheck] = useState("");
  const [checkingConnection, setCheckingConnection] = useState(false);
  const [testingServer, setTestingServer] = useState("");
  const [importedTokens, setImportedTokens] = useState<string[]>([]);
  const [syncPlan, setSyncPlan] = useState<SyncPlan | null>(null);
  const [syncClients, setSyncClients] = useState<string[]>(["codex", "claude", "cursor"]);
  const [takeoverClients, setTakeoverClients] = useState<string[]>([]);
  const [syncAvailable, setSyncAvailable] = useState(false);
  const [syncHistory, setSyncHistory] = useState<SyncHistory | null>(null);
  const [writeEnabled, setWriteEnabled] = useState<boolean | null>(null);
  const { confirm, dialog: confirmDialog } = useConfirm();

  const view: "skillhub" | "servers" = params.get("tab") === "servers" ? "servers" : "skillhub";
  const directoryInvalid = !!codexDirectory.trim() && !codexDirectory.trim().startsWith("/");
  const configCurrent = codexDirectory.trim() === checkedDirectory && !configCheckError && !directoryInvalid;
  const configMatched = configCurrent && mcpConnection?.codexConfigStatus === "match";
  const configStatus = !configCurrent ? "待检查" : configMatched ? "配置匹配" : mcpConnection?.codexConfigStatus === "missing" ? "未配置" : "未确认";
  const query = keyword.trim().toLocaleLowerCase();
  const visibleServers = servers.filter((server) => `${server.name} ${server.description ?? ""}`.toLocaleLowerCase().includes(query));
  const selectedServer = visibleServers.find((server) => server.id === selectedServerId) ?? visibleServers[0];
  const scanned = (sources ?? []).flatMap((source) => (source.candidates ?? []).map((candidate) => ({ source, candidate })));
  const importable = scanned.filter(({ candidate }) => !candidate.unsupported?.length);
  const unsupported = scanned.filter(({ candidate }) => candidate.unsupported?.length);
  const configFilePath = codexDirectory.trim() ? `${codexDirectory.trim()}/config.toml` : "~/.codex/config.toml";

  useEffect(() => {
    if (!notice || error) return;
    const timer = window.setTimeout(() => setNotice(""), 4000);
    return () => window.clearTimeout(timer);
  }, [notice, error]);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setLoadError("");
    try {
      const result = await listMcpServers<{ servers?: Server[] }>({}, { signal });
      if (!signal?.aborted) setServers(result.servers ?? []);
    } catch (err) {
      if (!signal?.aborted) setLoadError(message(err));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!mcpSupport) return;
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, mcpSupport]);

  useEffect(() => {
    const controller = new AbortController();
    void getSkillhubMcp<Partial<McpConnection> & { supported?: boolean; syncAvailable?: boolean }>({}, { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) {
        setMcpSupport(!!result.supported);
        if (result.supported && result.port) {
          setMcpConnection({ enabled: !!result.enabled, running: !!result.running, port: result.port, token: result.token ?? "", error: result.error, codexConfigStatus: result.codexConfigStatus });
          setMcpPort(result.port);
        }
        setSyncAvailable(!!result.syncAvailable);
      }
    }).catch((err) => { if (!controller.signal.aborted) setCapabilityError(message(err)); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!mcpSupport) return;
    const controller = new AbortController();
    void getMcpAccess<{ metadataWriteEnabled?: boolean }>({}, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setWriteEnabled(!!result.metadataWriteEnabled); })
      .catch((err) => { if (!controller.signal.aborted) setError(message(err)); });
    return () => controller.abort();
  }, [mcpSupport]);

  function setView(next: "skillhub" | "servers") {
    const updated = new URLSearchParams(params);
    if (next === "servers") updated.set("tab", "servers");
    else updated.delete("tab");
    setParams(updated, { replace: true });
  }

  function edit(server: Server) {
    const names = server.transport === "stdio" ? server.envNames : server.headerNames;
    setDraft({
      id: server.id, name: server.name, transport: server.transport,
      command: server.command ?? "", args: (server.args ?? []).join("\n"),
      url: server.url ?? "", description: server.description ?? "",
      variables: (names ?? []).map((name) => ({ name, saved: true })),
    });
    setError("");
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft || busy) return;
    setBusy(true);
    setError("");
    try {
      const variables = draft.variables.map(({ name, value }) => ({ name, ...(value === undefined ? {} : { value }) }));
      await saveMcpServer({
        serverId: draft.id,
        server: {
          name: draft.name, transport: draft.transport, description: draft.description,
          command: draft.transport === "stdio" ? draft.command : "",
          args: draft.transport === "stdio" && draft.args ? draft.args.split("\n") : [],
          url: draft.transport === "http" ? draft.url : "",
          env: draft.transport === "stdio" ? variables : [],
          headers: draft.transport === "http" ? variables : [],
        },
      });
      setDraft(null);
      setTestResult(null);
      await load();
      setNotice("服务已保存。");
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(server: Server) {
    if (busy) return;
    const ok = await confirm({
      title: `删除服务「${server.name}」？`,
      message: "客户端配置会保留并解除管理。请先处理同步冲突并清理该服务的备份。",
      confirmLabel: "删除",
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    setError("");
    try {
      await deleteMcpServer({ serverId: server.id });
      setTestResult(null);
      await load();
      setNotice(`已删除服务「${server.name}」。`);
    } catch (err) {
      setError(`${message(err)}。如有未完成的同步或备份，请先在同步记录中处理。`);
    } finally {
      setBusy(false);
    }
  }

  async function test(server: Server) {
    if (busy) return;
    const target = server.transport === "stdio" ? JSON.stringify([server.command, ...(server.args ?? [])], null, 2) : server.url;
    const ok = await confirm({
      title: server.transport === "stdio" ? "启动本地命令并测试连接？" : "连接远程服务并测试？",
      message: `${target}\n\n仅在信任此服务时继续。`,
      confirmLabel: "继续测试",
    });
    if (!ok) return;
    setSelectedServerId(server.id);
    setSyncPlan(null);
    setSyncHistory(null);
    setBusy(true);
    setTestingServer(server.id);
    setError("");
    setTestResult(null);
    try {
      const result = await testMcpServer<{ status: string; tools?: TestResult["tools"] }>({ serverId: server.id });
      setTestResult({ id: server.id, testedAt: new Date(), ...result });
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
      setTestingServer("");
    }
  }

  async function scan() {
    setBusy(true);
    setError("");
    try {
      const result = await scanMcpClients<{ sources?: Source[] }>({});
      setSources(result.sources ?? []);
      setImportedTokens([]);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  async function importCandidate(candidate: Candidate) {
    if (!candidate.token || busy) return;
    const ok = await confirm({
      title: `导入「${candidate.name}」？`,
      message: "配置中的凭据将以明文保存在本机数据库。",
      confirmLabel: "导入",
    });
    if (!ok) return;
    setBusy(true);
    setError("");
    try {
      await importMcpCandidate({ token: candidate.token });
      await load();
      setImportedTokens((tokens) => [...tokens, candidate.token!]);
    } catch (err) {
      setError(`${message(err)}。若配置已更改或服务同名，请重新扫描并检查现有服务。`);
    } finally {
      setBusy(false);
    }
  }

  async function changeMcp(enabled: boolean, port = mcpConnection?.port ?? mcpPort) {
    if (busy) return;
    setBusy(true);
    setError("");
    setConnectionCheck("");
    try {
      const result = await setSkillhubMcp<Partial<McpConnection>>({ enabled, port });
      setMcpConnection({ enabled: !!result.enabled, running: !!result.running, port: result.port ?? port, token: result.token ?? "", error: result.error, codexConfigStatus: result.codexConfigStatus });
      setCheckedDirectory("");
      setConfigCheckError("");
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  async function checkCodexConfig() {
    if (busy || !mcpConnection || directoryInvalid) return;
    setBusy(true);
    setRefreshingCodex(true);
    setRefreshCount((count) => count + 1);
    setConfigCheckError("");
    try {
      const result = await getSkillhubMcp<Partial<McpConnection>>({ codexDirectory: codexDirectory.trim() });
      setCheckedDirectory(codexDirectory.trim());
      const port = result.port ?? mcpConnection.port;
      setMcpPort((current) => current === mcpConnection.port ? port : current);
      if (port !== mcpConnection.port || !!result.running !== mcpConnection.running || !!result.enabled !== mcpConnection.enabled || (result.token ?? "") !== mcpConnection.token) {
        setConnectionCheck("");
      }
      setMcpConnection((current) => current ? { ...current, enabled: !!result.enabled, running: !!result.running, port: result.port ?? current.port, token: result.token ?? "", error: result.error, codexConfigStatus: result.codexConfigStatus } : current);
    } catch (err) {
      setConfigCheckError(`检查失败：${message(err)}。请重试。`);
    } finally {
      setRefreshingCodex(false);
      setBusy(false);
    }
  }

  async function checkConnection() {
    if (busy) return;
    setBusy(true);
    setCheckingConnection(true);
    setConnectionCheck("");
    try {
      const result = await testSkillhubMcp<{ status: string; tools?: { name: string }[] }>({});
      const messages: Record<string, string> = {
        stopped: "服务未运行，请先启用 MCP 服务。",
        unavailable: "当前环境不支持 SkillHub MCP。",
        authentication_failed: "服务认证失败，请重新测试；仍失败时检查服务配置。",
        timeout: "连接超时，请检查本机服务状态。",
        failed: "连接失败，请检查本机服务状态和端口。",
      };
      setConnectionCheck(result.status === "ok" ? `服务连接成功，发现 ${result.tools?.length ?? 0} 个工具。此检查不代表 Codex 已连接。` : messages[result.status] ?? "连接检查失败，请重试。");
    } catch (err) {
      setConnectionCheck(`连接检查失败：${message(err)}`);
    } finally {
      setBusy(false);
      setCheckingConnection(false);
    }
  }

  async function changeWriteAccess(enabled: boolean) {
    if (busy) return;
    if (enabled) {
      const ok = await confirm({
        title: "允许修改技能信息？",
        message: "开启后，MCP 客户端可修改技能的分类、用途和标签，且可能不会逐次询问。",
        confirmLabel: "允许",
      });
      if (!ok) return;
    }
    setBusy(true);
    setError("");
    try {
      await setMcpAccess({ metadataWriteEnabled: enabled });
      setWriteEnabled(enabled);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  async function previewSync(server: Server, takeover: string[] = [], remove = false) {
    if (busy) return;
    setSelectedServerId(server.id);
    setTestResult(null);
    setSyncHistory(null);
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await previewMcpSync<{ token?: string; targets?: SyncTarget[] }>({ serverId: server.id, clients: syncClients, takeoverClients: takeover, remove });
      setTakeoverClients(takeover);
      setSyncPlan({ server, remove, token: result.token, targets: result.targets ?? [] });
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  async function applySync() {
    if (!syncPlan?.token || busy) return;
    const ok = await confirm({
      title: syncPlan.remove ? "确认移除已管理的客户端配置？" : "确认写入客户端配置？",
      message: "配置文件和备份可能包含明文凭据。",
      confirmLabel: syncPlan.remove ? "确认移除" : "确认同步",
      danger: syncPlan.remove,
    });
    if (!ok) return;
    setBusy(true);
    setError("");
    try {
      const result = await applyMcpSync<{ results?: { client: string; status: string; operationId?: string }[] }>({ serverId: syncPlan.server.id, token: syncPlan.token });
      setSyncPlan({ ...syncPlan, token: undefined, results: result.results ?? [] });
    } catch (err) {
      setError(`${message(err)}。请重新预览后再试。`);
    } finally {
      setBusy(false);
    }
  }

  async function showHistory(server: Server, beforeOperationId = "") {
    if (busy) return;
    setSelectedServerId(server.id);
    setTestResult(null);
    setSyncPlan(null);
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await listMcpSyncHistory<{ operations?: SyncHistory["operations"]; nextBeforeOperationId?: string }>({ serverId: server.id, beforeOperationId });
      setSyncHistory((history) => ({
        server,
        operations: [...(beforeOperationId && history?.server.id === server.id ? history.operations : []), ...(result.operations ?? [])],
        nextBeforeOperationId: result.nextBeforeOperationId,
      }));
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  async function restoreSync(server: Server, client: string, operationId: string) {
    if (busy) return;
    const ok = await confirm({
      title: `恢复 ${client} 同步前的配置？`,
      message: "如果配置文件在同步后发生过修改，系统将拒绝恢复。",
      confirmLabel: "检查并恢复",
    });
    if (!ok) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await restoreMcpSync({ serverId: server.id, client, operationId });
      setNotice(`${client} 已恢复到本次操作之前的配置。`);
      setSyncPlan((plan) => plan?.server.id === server.id ? { ...plan, token: undefined, results: plan.results?.map((item) => item.operationId === operationId ? { ...item, status: "restored", operationId: undefined } : item) } : plan);
      if (syncHistory?.server.id === server.id) {
        const result = await listMcpSyncHistory<{ operations?: SyncHistory["operations"]; nextBeforeOperationId?: string }>({ serverId: server.id });
        setSyncHistory({ server, operations: result.operations ?? [], nextBeforeOperationId: result.nextBeforeOperationId });
      }
    } catch (err) {
      setError(`${message(err)}。配置可能已变化，请检查后再操作。`);
    } finally {
      setBusy(false);
    }
  }

  async function keepConflict(server: Server, client: string, operationId: string) {
    if (busy) return;
    const ok = await confirm({
      title: `保留 ${client} 当前文件？`,
      message: "此操作会结束这条中断记录但不会修改文件，之后请重新预览同步状态。",
      confirmLabel: "保留当前文件",
    });
    if (!ok) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await keepMcpSyncConflict({ serverId: server.id, client, operationId });
      setSyncHistory((history) => history?.server.id === server.id ? { ...history, operations: history.operations.map((item) => item.operationId === operationId ? { ...item, status: "aborted" } : item) } : history);
      setSyncPlan(null);
      setNotice(`${client} 已保留当前文件，请重新预览同步状态。`);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  async function deleteBackup(server: Server, client: string, operationId: string) {
    if (busy) return;
    const ok = await confirm({
      title: `永久删除 ${client} 的备份？`,
      message: "删除后将无法用此记录恢复原配置；客户端当前配置不受影响。",
      confirmLabel: "永久删除",
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await deleteMcpSyncBackup({ serverId: server.id, client, operationId });
      setSyncHistory((history) => history?.server.id === server.id ? { ...history, operations: history.operations.map((item) => item.operationId === operationId ? { ...item, backupAvailable: false, restoreAvailable: false } : item) } : history);
      setNotice(`${client} 的备份已删除，客户端配置未更改。`);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  const pageHeading = (
    <div className="page-detail-heading">
      <div className="detail-identity">
        <h1>MCP 服务</h1>
        <p className="detail-purpose">连接技能库，管理本机和远程 MCP 服务。</p>
      </div>
    </div>
  );

  if (capabilityError) return <main className="page-detail-shell">{pageHeading}<Failure error={`无法读取 MCP 能力：${capabilityError}`} /></main>;
  if (mcpSupport === null) return <main className="page-detail-shell">{pageHeading}<p role="status" className="empty-state"><Loading>正在读取 MCP 能力…</Loading></p></main>;
  if (!mcpSupport) {
    return (
      <main className="page-detail-shell">
        {pageHeading}
        <div className="empty-state"><strong>MCP 管理暂不可用</strong><p>当前服务未绑定本机回环地址，远程部署的 MCP 接入尚未支持。</p></div>
      </main>
    );
  }

  return (
    <main className="page-detail-shell">
      {pageHeading}
      <Tabs
        label="MCP 服务"
        value={view}
        items={[{ value: "skillhub", label: "连接到 Codex" }, { value: "servers", label: "管理其他服务" }]}
        onChange={setView}
      />

      {!draft && !sources && (error || notice) && (
        <OverlayStack>
          <OperationFeedback error={error} notice={notice} floating dismiss={() => { setError(""); setNotice(""); }} />
        </OverlayStack>
      )}

      <div hidden={view !== "skillhub"}>
        <div className="detail-layout has-sidebar">
          <div className="detail-main">
            <section className="mcp-connect-group" aria-labelledby="mcp-service-title">
              <div className="mcp-step-heading">
                <span className="mcp-step-number" aria-hidden="true">1</span>
                <h2 id="mcp-service-title"><span className="sr-only">第 1 步：</span>启动并测试服务</h2>
              </div>
              {mcpConnection ? (
                <>
                  <Failure error={mcpConnection.error ?? ""} />
                  <div>
                    <div className="mcp-setting">
                      <div>
                        <strong>{mcpConnection.running ? "服务已启动" : "服务未运行"}</strong>
                        <p className="mcp-connection-feedback" role="status">
                          {connectionCheck || (mcpConnection.running ? "测试本机服务及工具是否可用。" : "启动服务后即可连接。")}
                        </p>
                      </div>
                      {mcpConnection.running ? (
                        <button type="button" className="secondary" disabled={busy} onClick={() => void checkConnection()}>
                          {checkingConnection ? <Loading>测试中…</Loading> : "测试服务"}
                        </button>
                      ) : (
                        <button type="button" disabled={busy} onClick={() => void changeMcp(true)}>
                          {mcpConnection.enabled ? "重试启动" : "启用服务"}
                        </button>
                      )}
                    </div>
                    <details className="mcp-advanced">
                      <summary>服务设置</summary>
                      <div className="mcp-setting">
                        <div><strong>启用 MCP 服务</strong><p>SkillHub 关闭后服务停止。</p></div>
                        <label>
                          <input type="checkbox" checked={mcpConnection.enabled} disabled={busy} onChange={(event) => void changeMcp(event.target.checked)} />
                          <span className="sr-only">启用 MCP 服务</span>
                        </label>
                      </div>
                      <div className="mcp-setting">
                        <div><strong>监听端口</strong><p>更改后需更新客户端配置。</p></div>
                        <div className="mcp-connection-row">
                          <label>
                            <span className="sr-only">监听端口</span>
                            <input type="number" min="1" max="65535" value={mcpPort || ""} onChange={(event) => setMcpPort(Number(event.target.value))} />
                          </label>
                          <button type="button" className="secondary" disabled={busy || !Number.isInteger(mcpPort) || mcpPort < 1 || mcpPort > 65535 || mcpPort === mcpConnection.port} onClick={() => void changeMcp(mcpConnection.enabled, mcpPort)}>
                            保存
                          </button>
                        </div>
                      </div>
                      {writeEnabled !== null && (
                        <div className="mcp-setting">
                          <div><strong>允许修改技能信息</strong><p>客户端可修改分类、用途和标签，且可能不会逐次询问。</p></div>
                          <label>
                            <input type="checkbox" checked={writeEnabled} disabled={busy} onChange={(event) => void changeWriteAccess(event.target.checked)} />
                            <span className="sr-only">允许修改技能信息</span>
                          </label>
                        </div>
                      )}
                    </details>
                  </div>
                </>
              ) : <p className="hint">无法读取 MCP 服务状态。</p>}
            </section>

            <section className="mcp-connect-group" aria-labelledby="mcp-config-title">
              <div className="mcp-step-heading">
                <span className="mcp-step-number" aria-hidden="true">2</span>
                <h2 id="mcp-config-title"><span className="sr-only">第 2 步：</span>配置 Codex</h2>
              </div>
              {!configMatched && (
                <p className="mcp-config-status" role="status">
                  {directoryInvalid ? "请检查连接信息中的配置目录。"
                    : configCheckError || (codexDirectory.trim() !== checkedDirectory ? "目录已更改，请刷新状态。"
                      : (mcpConnection?.codexConfigStatus ? codexConfigLabels[mcpConnection.codexConfigStatus] ?? codexConfigLabels.unavailable
                        : "无法自动检查配置。仍可复制配置并手动添加，再在新的 Codex 会话中验证。"))}
                </p>
              )}
              <p className="mcp-step-note">将配置加入 <code>{configFilePath}</code>；已有同名条目时请更新。</p>
              <div className="mcp-step-actions">
                {mcpConnection && (
                  <CopyButton
                    value={`[mcp_servers.skillhub]\nurl = "http://127.0.0.1:${mcpConnection.port}/mcp"\nhttp_headers = { Authorization = "Bearer ${mcpConnection.token}" }`}
                    label="复制 Codex 配置"
                    variant={mcpConnection.running && !configMatched ? "primary" : "secondary"}
                    withIcon
                    disabled={!mcpConnection.token}
                  />
                )}
                <button type="button" className="secondary icon-button mcp-refresh" disabled={busy || directoryInvalid} aria-busy={refreshingCodex} onClick={() => void checkCodexConfig()}>
                  <RefreshCw key={refreshCount} className={`${refreshCount ? "is-rotating" : ""}${refreshingCodex ? " is-loading" : ""}`} size={14} strokeWidth={1.7} aria-hidden="true" />
                  {refreshingCodex ? "刷新中…" : "刷新状态"}
                </button>
              </div>
              <p className="mcp-step-note">配置含访问令牌，请妥善保存。</p>
            </section>

            <section className="mcp-connect-group" aria-labelledby="mcp-verify-title">
              <div className="mcp-step-heading">
                <span className="mcp-step-number" aria-hidden="true">3</span>
                <h2 id="mcp-verify-title"><span className="sr-only">第 3 步：</span>验证实际调用</h2>
              </div>
              <p className="mcp-step-note">打开新 Codex 会话，发送以下内容，确认工具调用并返回结果。</p>
              <div className="mcp-verify-prompt">
                <code>使用 SkillHub 搜索代码审查相关技能</code>
                <CopyButton value="使用 SkillHub 搜索代码审查相关技能" variant={configMatched && mcpConnection?.running ? "primary" : "secondary"} />
              </div>
            </section>
          </div>

          <aside className="page-detail-sidebar" aria-label="连接信息">
            <h2>连接信息</h2>
            <dl className="detail-facts">
              <dt>本机服务</dt>
              <dd>
                <span className={`mcp-status${mcpConnection?.running ? " is-running" : ""}`}>
                  <span aria-hidden="true" />
                  {mcpConnection ? (mcpConnection.running ? "运行中" : "已停止") : "不可用"}
                </span>
              </dd>
              {mcpConnection && <><dt>服务地址</dt><dd><code>http://127.0.0.1:{mcpConnection.port}/mcp</code></dd></>}
              <dt>Codex 配置</dt><dd>{configStatus}</dd>
              <dt>配置文件</dt>
              <dd>
                <code>{configFilePath}</code>
                <div><CopyButton value={configFilePath} label="复制路径" /></div>
                <details className="mcp-directory">
                  <summary>使用自定义配置目录</summary>
                  <label>
                    目录绝对路径
                    <input
                      type="text"
                      value={codexDirectory}
                      placeholder="留空使用 ~/.codex"
                      disabled={busy}
                      aria-invalid={directoryInvalid}
                      aria-describedby={directoryInvalid ? "mcp-directory-error" : undefined}
                      onChange={(event) => { setCodexDirectory(event.target.value); setConfigCheckError(""); }}
                    />
                    {directoryInvalid && <span id="mcp-directory-error" role="alert" className="error-text">请填写绝对路径。</span>}
                  </label>
                </details>
              </dd>
            </dl>
          </aside>
        </div>
      </div>

      <div hidden={view !== "servers"}>
        <div className="detail-layout has-sidebar">
          <section className="detail-main section-panel" aria-label="MCP 服务列表">
            <div className="mcp-search-row">
              <SearchInput label="搜索服务" placeholder="搜索名称或说明…" value={keyword} onChange={setKeyword} />
              <span role="status" className="result-count">
                {loading ? <Loading>正在读取…</Loading> : loadError ? "读取失败" : `${query ? "匹配" : "共"} ${visibleServers.length} 项`}
              </span>
              {keyword && <button type="button" className="text-button" onClick={() => setKeyword("")}>清除搜索</button>}
              <div className="action-row">
                <button type="button" className="secondary" disabled={busy} onClick={() => void scan()}>从客户端导入</button>
                <button type="button" disabled={busy} onClick={() => { setDraft(emptyDraft()); setError(""); }}>添加服务</button>
              </div>
            </div>
            <div className="version-table">
              {loading ? (
                <p role="status"><Loading>正在读取服务…</Loading></p>
              ) : loadError ? (
                <div className="mcp-load-error" role="alert">
                  <span>读取服务失败：{loadError}</span>
                  <button type="button" className="secondary" onClick={() => void load()}>重试</button>
                </div>
              ) : servers.length === 0 ? (
                <p className="hint">暂无服务，可从客户端导入或添加。</p>
              ) : visibleServers.length === 0 ? (
                <p className="hint">没有匹配的服务，请尝试其他关键词。</p>
              ) : (
                <>
                  <div className="mcp-server-columns" aria-hidden="true"><span>服务</span><span>操作</span></div>
                  <ul className="mcp-server-list">
                    {visibleServers.map((server) => (
                      <li key={server.id}>
                        <div className={`mcp-server-row${selectedServer?.id === server.id ? " is-selected" : ""}`}>
                          <div className="mcp-server-info">
                            <div className="mcp-server-name">
                              <button type="button" className="mcp-server-select" aria-pressed={selectedServer?.id === server.id} onClick={() => setSelectedServerId(server.id)}>
                                {server.name}
                              </button>
                              <span className="badge">{server.transport === "stdio" ? "本地命令" : "远程 HTTP"}</span>
                            </div>
                            {server.description && <p>{server.description}</p>}
                          </div>
                          <div className="mcp-row-actions">
                            <button type="button" className="text-button" disabled={busy} onClick={() => void test(server)}>
                              {testingServer === server.id ? <Loading>测试中…</Loading> : "测试连接"}
                            </button>
                            <button type="button" className="text-button" disabled={busy} onClick={() => edit(server)}>编辑</button>
                            <Menu label={`${server.name} 更多操作`}>
                              <button type="button" disabled={busy || !syncAvailable} onClick={() => void previewSync(server)}>预览同步</button>
                              <button type="button" disabled={busy || !syncAvailable} onClick={() => void previewSync(server, [], true)}>移除客户端配置</button>
                              <button type="button" disabled={busy || !syncAvailable} onClick={() => void showHistory(server)}>同步记录</button>
                              <button type="button" className="danger-text" disabled={busy} onClick={() => void remove(server)}>删除</button>
                            </Menu>
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          </section>

          <aside className="page-detail-sidebar" aria-label="服务预览">
            <h2>服务预览</h2>
            {loading || loadError ? (
              <p className="hint">{loading ? <Loading>正在读取服务…</Loading> : "服务列表读取失败，请重试。"}</p>
            ) : selectedServer ? (
              <>
                <dl className="detail-facts">
                  <dt>名称</dt><dd>{selectedServer.name}</dd>
                  <dt>类型</dt><dd>{selectedServer.transport === "stdio" ? "本地命令" : "远程 HTTP"}</dd>
                  {selectedServer.description && <><dt>说明</dt><dd>{selectedServer.description}</dd></>}
                  <dt>{selectedServer.transport === "stdio" ? "命令" : "服务地址"}</dt>
                  <dd><code>{selectedServer.transport === "stdio" ? [selectedServer.command, ...(selectedServer.args ?? [])].filter(Boolean).join(" ") : selectedServer.url}</code></dd>
                </dl>

                {syncPlan?.server.id === selectedServer?.id && (
                  <section className="mcp-panel-result" aria-label="同步预览">
                    <h2>{syncPlan.remove ? "移除客户端配置" : "同步"} {syncPlan.server.name}</h2>
                    <p className="hint">预览不会启动服务。目标文件及其受保护备份可能包含明文凭据；未受管理的同名配置需单独接管。</p>
                    {syncPlan.targets[0]?.backupDirectory && <p className="hint">备份目录：<code>{syncPlan.targets[0].backupDirectory}</code></p>}
                    <fieldset className="field-group">
                      <legend className="field-label">选择客户端</legend>
                      <div className="action-row">
                        {["codex", "claude", "cursor"].map((client) => (
                          <label className="checkbox-row" key={client}>
                            <input
                              type="checkbox"
                              checked={syncClients.includes(client)}
                              disabled={busy}
                              onChange={(event) => {
                                setSyncClients(event.target.checked ? [...syncClients, client] : syncClients.filter((item) => item !== client));
                                setTakeoverClients([]);
                                setSyncPlan({ ...syncPlan, token: undefined, targets: [], results: undefined });
                              }}
                            />
                            <span>{client}</span>
                          </label>
                        ))}
                        <button type="button" className="secondary" disabled={busy || !syncClients.length} onClick={() => void previewSync(syncPlan.server, [], syncPlan.remove)}>重新预览</button>
                      </div>
                    </fieldset>
                    <ul>
                      {syncPlan.targets.map((target) => (
                        <li key={target.client}>
                          <strong>{target.client}</strong> · {syncLabels[target.status] ?? target.status} <small>{target.path}</small>
                          {!!target.changedFields?.length && <span> · 变更字段：{target.changedFields.map((field) => syncFields[field] ?? field).join("、")}（值已隐藏）</span>}
                          {!syncPlan.remove && (target.status === "unmanaged" || target.status === "modified") && !syncPlan.results && (
                            <button
                              type="button"
                              className="secondary"
                              disabled={busy}
                              onClick={() => void (async () => {
                                const ok = await confirm({
                                  title: `接管 ${target.client} 当前配置？`,
                                  message: "接管并重新预览后，确认同步将覆盖该客户端中的同名服务条目。",
                                  confirmLabel: "接管并预览",
                                });
                                if (ok) void previewSync(syncPlan.server, [...takeoverClients, target.client]);
                              })()}
                            >
                              接管并预览
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                    {syncPlan.results && (
                      <ul aria-live="polite">
                        {syncPlan.results.map((result) => (
                          <li key={result.client}>
                            {result.client}：{result.status === "restored" ? "已恢复同步前配置" : syncLabels[result.status] ?? result.status}
                            {result.status === "complete" && result.operationId && (
                              <> <button type="button" className="secondary" disabled={busy} onClick={() => void restoreSync(syncPlan.server, result.client, result.operationId!)}>恢复同步前配置</button></>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="dialog-actions">
                      <button type="button" className="secondary" disabled={busy} onClick={() => setSyncPlan(null)}>关闭</button>
                      {syncPlan.token && (
                        <button type="button" className={syncPlan.remove ? "danger" : undefined} disabled={busy} onClick={() => void applySync()}>
                          {syncPlan.remove ? "确认移除" : "确认同步"}
                        </button>
                      )}
                    </div>
                  </section>
                )}

                {syncHistory?.server.id === selectedServer?.id && (
                  <section className="mcp-panel-result" aria-label="同步记录">
                    <h2>{syncHistory.server.name} 的同步记录</h2>
                    <p className="hint">每次显示 50 条记录。恢复前会检查文件是否发生过后续更改；备份可能含明文凭据。</p>
                    {syncHistory.operations.length === 0 ? <p className="hint">暂无同步记录。</p> : (
                      <ul>
                        {syncHistory.operations.map((item) => (
                          <li key={item.operationId}>
                            <strong>{item.client}</strong> · {item.createTime} · {item.status === "complete" ? "已完成" : item.status === "conflict" ? "需要处理冲突" : item.status === "aborted" ? "已结束（未确认写入）" : "待恢复检查"} <small>{item.path}</small>
                            <div className="action-row">
                              {item.restoreAvailable && <button type="button" className="secondary" disabled={busy} onClick={() => void restoreSync(syncHistory.server, item.client, item.operationId)}>检查并恢复</button>}
                              {item.backupAvailable && <button type="button" className="secondary danger-text" disabled={busy} onClick={() => void deleteBackup(syncHistory.server, item.client, item.operationId)}>删除备份</button>}
                              {item.status === "conflict" && <button type="button" className="secondary" disabled={busy} onClick={() => void keepConflict(syncHistory.server, item.client, item.operationId)}>保留当前文件</button>}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="dialog-actions">
                      {syncHistory.nextBeforeOperationId && <button type="button" className="secondary" disabled={busy} onClick={() => void showHistory(syncHistory.server, syncHistory.nextBeforeOperationId)}>加载更多</button>}
                      <button type="button" className="secondary" onClick={() => setSyncHistory(null)}>关闭</button>
                    </div>
                  </section>
                )}

                {testResult?.id === selectedServer?.id && (
                  <section className="mcp-panel-result" aria-live="polite" aria-label="连接测试结果">
                    <div className="mcp-result-heading">
                      <span className={`mcp-result-status${testResult.status === "ok" ? " is-success" : " is-error"}`}>
                        {testResult.status === "ok" ? "测试成功" : "测试失败"}
                      </span>
                      <button type="button" className="text-button" onClick={() => setTestResult(null)}>清除</button>
                    </div>
                    <time className="mcp-result-time" dateTime={testResult.testedAt.toISOString()}>
                      {testResult.testedAt.toLocaleString("zh-CN", { year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })}
                    </time>
                    {testResult.status === "ok" ? (
                      <>
                        <p className="mcp-result-hint mcp-result-warning">
                          <Info size={13} strokeWidth={1.7} aria-hidden="true" />
                          <span>不代表客户端已连接。</span>
                        </p>
                        <details className="mcp-tools">
                          <summary>工具（{testResult.tools?.length ?? 0}）</summary>
                          <ul>
                            {testResult.tools?.map((tool) => (
                              <li key={tool.name}>
                                {tool.description ? <details><summary><code>{tool.name}</code></summary><p>{tool.description}</p></details> : <code>{tool.name}</code>}
                              </li>
                            ))}
                          </ul>
                        </details>
                      </>
                    ) : (
                      <p className="mcp-result-hint">
                        {testResult.status === "timeout" ? "连接超时，请检查服务是否可用。"
                          : testResult.status === "command_not_found" ? "找不到启动命令，请检查命令路径。"
                          : testResult.status === "authentication_failed" ? "认证失败，请检查凭据及服务权限。"
                          : "无法连接，请检查服务配置、网络及认证信息。"}
                      </p>
                    )}
                  </section>
                )}
              </>
            ) : <p className="hint">选择服务查看详情。</p>}
          </aside>
        </div>
      </div>

      {sources && (
        <Dialog title="从客户端导入" workflow disableClose={busy} onClose={() => { setSources(null); setError(""); }}>
          <div className="form-stack">
            <p className="hint">以下服务来自本机客户端配置。选择后可导入 SkillHub；扫描不会启动服务。</p>
            <Failure error={error} />
            {importable.length === 0 ? (
              <p className="mcp-import-empty">没有可直接导入的服务。</p>
            ) : (
              <ul className="mcp-import-list">
                {importable.map(({ source, candidate }) => (
                  <li key={`${source.client}:${candidate.name}`}>
                    <div>
                      <strong>{candidate.name}</strong>
                      <p>{source.client} · {candidate.transport === "stdio" ? "本地命令" : "远程 HTTP"}</p>
                    </div>
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy || !candidate.token || importedTokens.includes(candidate.token)}
                      onClick={() => void importCandidate(candidate)}
                    >
                      {candidate.token && importedTokens.includes(candidate.token) ? "已导入" : "导入"}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {unsupported.length > 0 && (
              <details className="mcp-import-details">
                <summary>无法导入的服务（{unsupported.length}）</summary>
                <p>这些配置包含 SkillHub 暂不支持的选项，无法完整导入。</p>
                <ul>
                  {unsupported.map(({ source, candidate }) => (
                    <li key={`${source.client}:${candidate.name}`}>
                      <strong>{candidate.name}</strong>
                      <span>{source.client} · {candidate.unsupported?.map((field) => unsupportedLabels[field] ?? field).join("、")}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <details className="mcp-import-details">
              <summary>查看扫描来源</summary>
              <ul>
                {sources.map((source) => (
                  <li key={source.client}>
                    <strong>{source.client}</strong>
                    <span>
                      {source.status === "ok" ? (source.candidates?.length ? `发现 ${source.candidates.length} 个服务` : "没有服务")
                        : source.status === "missing" ? "未发现配置文件"
                        : source.status === "invalid" ? "配置格式无效" : "无法读取配置"}
                    </span>
                    <code>{source.path}</code>
                  </li>
                ))}
              </ul>
            </details>
            <div className="dialog-actions">
              <button type="button" className="secondary" disabled={busy} onClick={() => { setSources(null); setError(""); }}>关闭</button>
            </div>
          </div>
        </Dialog>
      )}

      {draft && (
        <Dialog title={draft.id ? "编辑服务" : "添加服务"} className="mcp-dialog" disableClose={busy} onClose={() => { setDraft(null); setError(""); }}>
          <form className="form-stack" onSubmit={(event) => void save(event)}>
            <Failure error={error} />
            <div className="mcp-form-identity">
              <label>
                名称
                <input required maxLength={128} readOnly={!!draft.id} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
                {draft.id && <span className="hint">创建后不可修改</span>}
              </label>
              <label>
                类型
                <select value={draft.transport} onChange={(e) => setDraft({ ...draft, transport: e.target.value, variables: [] })}>
                  <option value="stdio">本地命令（stdio）</option>
                  <option value="http">远程 HTTP</option>
                </select>
              </label>
            </div>
            {draft.transport === "stdio" ? (
              <>
                <label>命令<input required value={draft.command} onChange={(e) => setDraft({ ...draft, command: e.target.value })} /></label>
                <label>参数（每行一个）<textarea rows={3} value={draft.args} onChange={(e) => setDraft({ ...draft, args: e.target.value })} /></label>
              </>
            ) : (
              <label>服务 URL<input type="url" required value={draft.url} onChange={(e) => setDraft({ ...draft, url: e.target.value })} /></label>
            )}
            <label>说明（可选）<input value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} /></label>
            <fieldset className="mcp-variables">
              <legend>{draft.transport === "stdio" ? "环境变量" : "请求头"}</legend>
              {draft.variables.map((variable, index) => (
                <div className="mcp-variable" key={index}>
                  <input aria-label="名称" placeholder="名称" required value={variable.name} readOnly={variable.saved} onChange={(e) => setDraft({ ...draft, variables: draft.variables.map((v, i) => i === index ? { ...v, name: e.target.value } : v) })} />
                  <input aria-label={`${variable.name || "变量"}的值`} type="password" placeholder={variable.saved ? "已保存，留空保持不变" : "值"} value={variable.value ?? ""} onChange={(e) => setDraft({ ...draft, variables: draft.variables.map((v, i) => i === index ? { ...v, value: v.saved && !e.target.value ? undefined : e.target.value } : v) })} />
                  <button type="button" className="secondary" onClick={() => setDraft({ ...draft, variables: draft.variables.filter((_, i) => i !== index) })}>移除</button>
                </div>
              ))}
              <button type="button" className="secondary" onClick={() => setDraft({ ...draft, variables: [...draft.variables, { name: "", value: "" }] })}>
                {draft.transport === "stdio" ? "添加环境变量" : "添加请求头"}
              </button>
              <p className="hint">值可能以明文保存在本机数据库。已保存的值留空保持不变。</p>
            </fieldset>
            <div className="dialog-actions">
              <button type="button" className="secondary" disabled={busy} onClick={() => { setDraft(null); setError(""); }}>取消</button>
              <button type="submit" disabled={busy}>{busy ? <Loading>正在保存…</Loading> : "保存"}</button>
            </div>
          </form>
        </Dialog>
      )}
      {confirmDialog}
    </main>
  );
}
