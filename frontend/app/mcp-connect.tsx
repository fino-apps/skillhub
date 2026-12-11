import { ChevronRight, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { getMcpAccess, getSkillhubMcp, setMcpAccess, setSkillhubMcp, testSkillhubMcp } from "@/generated/api-client";
import { message } from "./library-api";
import { Loading } from "./loading";
import { CopyButton, Failure, SegmentedControl, type ConfirmOptions } from "./skill-ui";

export type ConnectedClient = {
  name: string;
  version?: string;
  activeCount?: number;
  lastSeenAt?: string;
};

export type McpConnection = {
  enabled: boolean;
  running: boolean;
  port: number;
  token: string;
  error?: string;
  configStatus?: string;
  connectedClients?: ConnectedClient[];
};

type ClientId = "codex" | "claude" | "gemini" | "antigravity" | "cursor" | "other";

type ClientProfile = {
  id: ClientId;
  label: string;
  isIde?: boolean;
  supportsCheck: boolean;
  defaultPath: string;
  fileName: string;
  dirPlaceholder: string;
  snippet: (url: string, token: string) => string;
  cliCommand?: (url: string, token: string) => string;
};

const clientProfiles: readonly ClientProfile[] = [
  {
    id: "codex",
    label: "Codex",
    supportsCheck: true,
    defaultPath: "~/.codex/config.toml",
    fileName: "config.toml",
    dirPlaceholder: "留空使用 ~/.codex",
    snippet: (url, token) => `[mcp_servers.skillhub]\nurl = "${url}"\nhttp_headers = { Authorization = "Bearer ${token}" }`,
  },
  {
    id: "claude",
    label: "Claude Code",
    supportsCheck: true,
    defaultPath: "~/.claude.json",
    fileName: ".claude.json",
    dirPlaceholder: "留空使用 ~",
    snippet: (url, token) => JSON.stringify({
      mcpServers: {
        skillhub: {
          type: "http",
          url,
          headers: { Authorization: `Bearer ${token}` },
        },
      },
    }, null, 2),
    cliCommand: (url, token) => `claude mcp add --transport http --scope user --header "Authorization: Bearer ${token}" skillhub ${url}`,
  },
  {
    id: "gemini",
    label: "Gemini CLI",
    supportsCheck: true,
    defaultPath: "~/.gemini/settings.json",
    fileName: "settings.json",
    dirPlaceholder: "留空使用 ~/.gemini",
    snippet: (url, token) => JSON.stringify({
      mcpServers: {
        skillhub: {
          httpUrl: url,
          headers: { Authorization: `Bearer ${token}` },
        },
      },
    }, null, 2),
  },
  {
    id: "antigravity",
    label: "Antigravity",
    isIde: true,
    supportsCheck: true,
    defaultPath: "~/.gemini/antigravity/mcp_config.json",
    fileName: "mcp_config.json",
    dirPlaceholder: "留空使用 ~/.gemini/antigravity",
    snippet: (url, token) => JSON.stringify({
      mcpServers: {
        skillhub: {
          serverUrl: url,
          headers: { Authorization: `Bearer ${token}` },
        },
      },
    }, null, 2),
  },
  {
    id: "cursor",
    label: "Cursor",
    isIde: true,
    supportsCheck: true,
    defaultPath: "~/.cursor/mcp.json",
    fileName: "mcp.json",
    dirPlaceholder: "留空使用 ~/.cursor",
    snippet: (url, token) => JSON.stringify({
      mcpServers: {
        skillhub: {
          url,
          headers: { Authorization: `Bearer ${token}` },
        },
      },
    }, null, 2),
  },
  {
    id: "other",
    label: "其他",
    supportsCheck: false,
    defaultPath: "",
    fileName: "",
    dirPlaceholder: "",
    snippet: (url, token) => JSON.stringify({
      mcpServers: {
        skillhub: {
          type: "http",
          url,
          headers: { Authorization: `Bearer ${token}` },
        },
      },
    }, null, 2),
  },
];

function getConfigBadgeLabel({
  directoryInvalid,
  configCheckError,
  refreshingConfig,
  configCurrent,
  configMatched,
  rawStatus,
}: {
  directoryInvalid: boolean;
  configCheckError: string;
  refreshingConfig: boolean;
  configCurrent: boolean;
  configMatched: boolean;
  rawStatus?: string;
}) {
  if (directoryInvalid) return "目录无效";
  if (configCheckError) return "检查失败";
  if (refreshingConfig) return "检查中…";
  if (!configCurrent) return "待刷新";
  if (configMatched) return "已配置";
  switch (rawStatus) {
    case "missing":
      return "尚未配置";
    case "mismatch":
      return "配置需更新";
    case "invalid":
      return "格式无效";
    case "unreadable":
      return "无法读取";
    case "unsupported":
      return "需手动检查";
    default:
      return "无法检查";
  }
}

const knownClientKeywords: readonly { id: Exclude<ClientId, "other">; label: string; keyword: string }[] = [
  { id: "antigravity", label: "Antigravity", keyword: "antigravity" },
  { id: "claude", label: "Claude Code", keyword: "claude" },
  { id: "codex", label: "Codex", keyword: "codex" },
  { id: "cursor", label: "Cursor", keyword: "cursor" },
  { id: "gemini", label: "Gemini CLI", keyword: "gemini" },
];

function matchClientId(name: string): Exclude<ClientId, "other"> | undefined {
  const lower = name.toLowerCase();
  return knownClientKeywords.find((item) => lower.includes(item.keyword))?.id;
}

function formatClientLabel(name: string) {
  const matched = matchClientId(name);
  return matched ? (knownClientKeywords.find((item) => item.id === matched)?.label ?? name) : name;
}

function formatRelativeTime(iso?: string) {
  if (!iso) return "";
  const seconds = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (Number.isNaN(seconds) || seconds < 60) return "刚刚";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} 小时前` : `${Math.floor(hours / 24)} 天前`;
}

function mergeConnection(current: McpConnection | null, result: Partial<McpConnection>): McpConnection | null {
  if (!current) return current;
  return {
    ...current,
    enabled: result.enabled ?? current.enabled,
    running: result.running ?? current.running,
    port: result.port ?? current.port,
    token: result.token ?? current.token,
    error: result.error,
    configStatus: result.configStatus ?? current.configStatus,
    connectedClients: result.connectedClients ?? current.connectedClients,
  };
}

export default function McpConnect({
  initialConnection,
  confirm,
  onError,
}: {
  initialConnection: McpConnection | null;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  onError: (error: string) => void;
}) {
  const [mcpConnection, setMcpConnection] = useState<McpConnection | null>(initialConnection);
  const [mcpPort, setMcpPort] = useState(initialConnection?.port ?? 31201);
  const [client, setClient] = useState<ClientId>("codex");
  const [directories, setDirectories] = useState<Partial<Record<ClientId, string>>>({});
  const [checkedDirectories, setCheckedDirectories] = useState<Partial<Record<ClientId, string>>>({ codex: "" });
  const [clientStatuses, setClientStatuses] = useState<Partial<Record<ClientId, string>>>(() => (
    initialConnection?.configStatus ? { codex: initialConnection.configStatus } : {}
  ));
  const [configCheckError, setConfigCheckError] = useState("");
  const [refreshingConfig, setRefreshingConfig] = useState(false);
  const [refreshCount, setRefreshCount] = useState(0);
  const [connectionCheck, setConnectionCheck] = useState("");
  const [checkingConnection, setCheckingConnection] = useState(false);
  const [writeEnabled, setWriteEnabled] = useState<boolean | null>(null);
  const [showSnippet, setShowSnippet] = useState(false);
  const [busy, setBusy] = useState(false);
  const checkController = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void getMcpAccess<{ metadataWriteEnabled?: boolean }>({}, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setWriteEnabled(!!result.metadataWriteEnabled); })
      .catch((err) => { if (!controller.signal.aborted) onError(message(err)); });
    return () => controller.abort();
  }, [onError]);

  useEffect(() => () => checkController.current?.abort(), []);

  const profile = clientProfiles.find((item) => item.id === client) ?? clientProfiles[0];
  const clientName = profile.id === "other" ? "其他客户端" : profile.label;
  const customDirectory = directories[client] ?? "";
  const checkedDirectory = checkedDirectories[client];
  const rawStatus = clientStatuses[client];
  const directoryInvalid = profile.supportsCheck && !!customDirectory.trim() && !customDirectory.trim().startsWith("/");
  const configCurrent = profile.supportsCheck && checkedDirectory !== undefined && customDirectory.trim() === checkedDirectory && !configCheckError && !directoryInvalid;
  const configMatched = configCurrent && rawStatus === "match";
  const configStatus = !profile.supportsCheck ? "手动配置" : !configCurrent ? "待检查" : configMatched ? "已配置" : rawStatus === "missing" ? "未配置" : "未确认";
  const configFilePath = profile.supportsCheck
    ? (customDirectory.trim() ? `${customDirectory.trim().replace(/\/+$/, "")}/${profile.fileName}` : profile.defaultPath)
    : "";
  const mcpUrl = mcpConnection ? `http://127.0.0.1:${mcpConnection.port}/mcp` : "";
  const configSnippet = mcpConnection ? profile.snippet(mcpUrl, mcpConnection.token) : "";
  const cliCommand = mcpConnection && profile.cliCommand ? profile.cliCommand(mcpUrl, mcpConnection.token) : "";

  const connectedClients = mcpConnection?.connectedClients ?? [];
  const matchedConnected = connectedClients.find((item) => (
    client === "other" ? !matchClientId(item.name) : matchClientId(item.name) === client
  ));

  const hasConnection = !!mcpConnection;
  useEffect(() => {
    if (!hasConnection) return;
    let controller: AbortController | null = null;
    const syncOnFocus = () => {
      if (document.visibilityState === "hidden") return;
      const trimmed = (directories[client] ?? "").trim();
      if (trimmed && !trimmed.startsWith("/")) return;
      controller?.abort();
      controller = new AbortController();
      const signal = controller.signal;
      void getSkillhubMcp<Partial<McpConnection>>(
        {
          client: profile.supportsCheck ? client : "",
          configDirectory: profile.supportsCheck ? trimmed : "",
        },
        { signal },
      ).then((result) => {
        if (signal.aborted) return;
        if (profile.supportsCheck) {
          setCheckedDirectories((current) => ({ ...current, [client]: trimmed }));
          setClientStatuses((current) => ({ ...current, [client]: result.configStatus }));
        }
        setMcpConnection((current) => mergeConnection(current, result));
      }).catch(() => {});
    };
    window.addEventListener("focus", syncOnFocus);
    document.addEventListener("visibilitychange", syncOnFocus);
    return () => {
      controller?.abort();
      window.removeEventListener("focus", syncOnFocus);
      document.removeEventListener("visibilitychange", syncOnFocus);
    };
  }, [client, directories, hasConnection, profile.supportsCheck]);

  async function refreshClientConfig(targetClient: ClientId, dirValue = directories[targetClient] ?? "") {
    const targetProfile = clientProfiles.find((item) => item.id === targetClient);
    if (!mcpConnection || !targetProfile?.supportsCheck) return;
    const trimmed = dirValue.trim();
    if (trimmed && !trimmed.startsWith("/")) return;
    checkController.current?.abort();
    const controller = new AbortController();
    checkController.current = controller;
    setRefreshingConfig(true);
    setRefreshCount((count) => count + 1);
    setConfigCheckError("");
    try {
      const result = await getSkillhubMcp<Partial<McpConnection>>(
        { client: targetClient, configDirectory: trimmed },
        { signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      setCheckedDirectories((current) => ({ ...current, [targetClient]: trimmed }));
      setClientStatuses((current) => ({ ...current, [targetClient]: result.configStatus }));
      const port = result.port ?? mcpConnection.port;
      setMcpPort((current) => current === mcpConnection.port ? port : current);
      if (port !== mcpConnection.port || !!result.running !== mcpConnection.running || !!result.enabled !== mcpConnection.enabled || (result.token ?? "") !== mcpConnection.token) {
        setConnectionCheck("");
      }
      setMcpConnection((current) => mergeConnection(current, {
        ...result,
        enabled: !!result.enabled,
        running: !!result.running,
        token: result.token ?? "",
      }));
    } catch (err) {
      if (!controller.signal.aborted) setConfigCheckError(`检查失败：${message(err)}。请重试。`);
    } finally {
      if (checkController.current === controller) setRefreshingConfig(false);
    }
  }

  function selectClient(next: ClientId) {
    setClient(next);
    setConfigCheckError("");
    const nextProfile = clientProfiles.find((item) => item.id === next);
    if (nextProfile?.supportsCheck && checkedDirectories[next] === undefined) {
      void refreshClientConfig(next, directories[next] ?? "");
    }
  }

  async function changeMcp(enabled: boolean, port = mcpConnection?.port ?? mcpPort) {
    if (busy) return;
    setBusy(true);
    onError("");
    setConnectionCheck("");
    try {
      const result = await setSkillhubMcp<Partial<McpConnection>>({ enabled, port });
      setMcpConnection({
        enabled: !!result.enabled,
        running: !!result.running,
        port: result.port ?? port,
        token: result.token ?? "",
        error: result.error,
        configStatus: result.configStatus,
        connectedClients: result.connectedClients ?? [],
      });
      setCheckedDirectories({});
      setClientStatuses({});
      setConfigCheckError("");
    } catch (err) {
      onError(message(err));
    } finally {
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
      setConnectionCheck(
        result.status === "ok"
          ? `本机服务测试通过，已就绪 ${result.tools?.length ?? 0} 个工具（仅验证本机服务，不代表客户端已连接）。`
          : messages[result.status] ?? "连接检查失败，请重试。",
      );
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
    onError("");
    try {
      await setMcpAccess({ metadataWriteEnabled: enabled });
      setWriteEnabled(enabled);
    } catch (err) {
      onError(message(err));
    } finally {
      setBusy(false);
    }
  }

  return (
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
            <h2 id="mcp-config-title"><span className="sr-only">第 2 步：</span>配置{profile.id === "other" ? "其他客户端" : ` ${profile.label}`}</h2>
            <div className="mcp-heading-tools">
              <span className={`mcp-connected-pill${configMatched ? " is-connected" : ""}`} role="status">
                <span className="mcp-status-dot" aria-hidden="true" />
                <span>
                  {!profile.supportsCheck
                    ? "手动配置"
                    : getConfigBadgeLabel({
                      directoryInvalid,
                      configCheckError,
                      refreshingConfig,
                      configCurrent,
                      configMatched,
                      rawStatus,
                    })}
                </span>
              </span>
              {profile.supportsCheck && (
                <button type="button" className="secondary icon-button mcp-refresh" disabled={busy || refreshingConfig || directoryInvalid} aria-busy={refreshingConfig} onClick={() => void refreshClientConfig(client)}>
                  <RefreshCw key={refreshCount} className={`${refreshCount ? "is-rotating" : ""}${refreshingConfig ? " is-loading" : ""}`} size={14} strokeWidth={1.7} aria-hidden="true" />
                  {refreshingConfig ? "刷新中…" : "刷新状态"}
                </button>
              )}
            </div>
          </div>
          <SegmentedControl
            label="目标客户端"
            className="mcp-client-picker"
            value={client}
            items={clientProfiles.map((item) => ({ value: item.id, label: item.label }))}
            onChange={selectClient}
          />
          {!profile.supportsCheck && (
            <p className="mcp-step-note">适用于支持 Streamable HTTP 的客户端（如 Copilot、OpenCode 等）；可展开下方配置查看地址与令牌，并按目标客户端格式手动加入配置。</p>
          )}
          {profile.supportsCheck && (directoryInvalid || configCheckError || (configCurrent && (rawStatus === "invalid" || rawStatus === "unreadable" || rawStatus === "mismatch"))) && (
            <p className="mcp-step-note">
              {directoryInvalid ? "请先在右侧「连接信息」中修正配置目录路径。"
                : configCheckError ? configCheckError
                  : rawStatus === "invalid" ? <>配置文件 <code>{configFilePath}</code> 格式无效，请检查后重试。</>
                    : rawStatus === "unreadable" ? <>无法读取 <code>{configFilePath}</code>，请检查文件路径和权限。</>
                      : <>配置与当前服务不一致，请复制下方配置更新同名条目。</>}
            </p>
          )}
          <div className="mcp-snippet-card">
            <div className="mcp-snippet-header">
              <button
                type="button"
                className="mcp-snippet-trigger"
                aria-expanded={showSnippet}
                disabled={!mcpConnection?.token}
                onClick={() => setShowSnippet((open) => !open)}
              >
                <ChevronRight size={14} strokeWidth={1.8} className={`mcp-snippet-chevron${showSnippet ? " is-open" : ""}`} aria-hidden="true" />
                {profile.supportsCheck ? <code>{configFilePath}</code> : <span>通用配置（Streamable HTTP）</span>}
              </button>
              <div className="mcp-snippet-actions">
                {cliCommand && (
                  <CopyButton
                    value={cliCommand}
                    label="复制 CLI 命令"
                    variant="secondary"
                    disabled={!mcpConnection?.token}
                  />
                )}
                {mcpConnection && (
                  <CopyButton
                    value={configSnippet}
                    label="复制"
                    variant={mcpConnection.running && !configMatched ? "primary" : "secondary"}
                    withIcon
                    disabled={!mcpConnection.token}
                  />
                )}
              </div>
            </div>
            {showSnippet && mcpConnection?.token && (
              <pre className="copy-command mcp-snippet-code" tabIndex={0}><code>{configSnippet}</code></pre>
            )}
          </div>
          <p className="mcp-step-note">
            {profile.supportsCheck ? "已有同名条目时请更新；配置含访问令牌，请妥善保存。" : "配置含访问令牌，请妥善保存。"}
          </p>
        </section>

        <section className="mcp-connect-group" aria-labelledby="mcp-verify-title">
          <div className="mcp-step-heading">
            <span className="mcp-step-number" aria-hidden="true">3</span>
            <h2 id="mcp-verify-title"><span className="sr-only">第 3 步：</span>确认客户端连接</h2>
            <div className="mcp-heading-tools">
              <span className={`mcp-connected-pill${(matchedConnected?.activeCount ?? 0) > 0 ? " is-connected" : ""}`} role="status">
                <span className="mcp-status-dot" aria-hidden="true" />
                <span>
                  {matchedConnected
                    ? ((matchedConnected.activeCount ?? 0) > 0
                      ? `${clientName} 已连接${(matchedConnected.activeCount ?? 0) > 1 ? ` (${matchedConnected.activeCount})` : ""}`
                      : `${clientName} 最近连接 · ${formatRelativeTime(matchedConnected.lastSeenAt)}`)
                    : `${clientName} 尚未连接`}
                </span>
              </span>
            </div>
          </div>
          <p className="mcp-step-note">
            {matchedConnected
              ? "连接已就绪，现在可以检索技能库，"
              : profile.isIde
                ? `请在 ${clientName} 中刷新 MCP 配置或重启后打开新会话；连接后可检索技能库，`
                : `打开新 ${clientName} 会话后即可自动接入；连接后可检索技能库，`}
            或在 <Link to="/discover/recommendations">发现 → 项目推荐</Link> 中一键安装推荐技能。
          </p>
          {connectedClients.length > 0 && (
            <div className="mcp-connected-summary">
              <span className="mcp-connected-label">已接入</span>
              <ul className="mcp-connected-pills">
                {connectedClients.map((item) => {
                  const active = (item.activeCount ?? 0) > 0;
                  return (
                    <li key={item.name} className={`mcp-connected-pill${active ? " is-connected" : ""}`}>
                      <span className="mcp-status-dot" aria-hidden="true" />
                      <span>
                        {formatClientLabel(item.name)}
                        {active
                          ? ((item.activeCount ?? 0) > 1 ? ` (${item.activeCount})` : "")
                          : ` · ${formatRelativeTime(item.lastSeenAt)}`}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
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
          {mcpConnection && <><dt>服务地址</dt><dd><code>{mcpUrl}</code></dd></>}
          <dt>已连接客户端</dt>
          <dd>
            {connectedClients.length === 0 ? (
              <span className="hint">暂无</span>
            ) : (
              <ul className="mcp-connected-clients">
                {connectedClients.map((item) => {
                  const active = (item.activeCount ?? 0) > 0;
                  return (
                    <li key={item.name} className={`mcp-status${active ? " is-running" : ""}`}>
                      <span aria-hidden="true" />
                      {formatClientLabel(item.name)}
                      {active
                        ? ((item.activeCount ?? 0) > 1 ? ` (${item.activeCount})` : "")
                        : ` · ${formatRelativeTime(item.lastSeenAt)}`}
                    </li>
                  );
                })}
              </ul>
            )}
          </dd>
          <dt>{clientName} 配置</dt><dd>{configStatus}</dd>
          {profile.supportsCheck && (
            <>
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
                      value={customDirectory}
                      placeholder={profile.dirPlaceholder}
                      disabled={busy}
                      aria-invalid={directoryInvalid}
                      aria-describedby={directoryInvalid ? "mcp-directory-error" : undefined}
                      onChange={(event) => {
                        const value = event.target.value;
                        setDirectories((current) => ({ ...current, [client]: value }));
                        setConfigCheckError("");
                      }}
                    />
                    {directoryInvalid && <span id="mcp-directory-error" role="alert" className="error-text">请填写绝对路径。</span>}
                  </label>
                </details>
              </dd>
            </>
          )}
        </dl>
      </aside>
    </div>
  );
}
