import { Check, ChevronRight, Pencil, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { applySkillhubMcpConfig, getMcpAccess, getSkillhubMcp, previewSkillhubMcpConfig, setMcpAccess, setSkillhubMcp, testSkillhubMcp } from "@/generated/api-client";
import { message } from "./library-api";
import { TextDiffViewer } from "./compare-panel";
import { CopyButton, Dialog, Failure, type ConfirmOptions } from "./skill-ui";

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
    defaultPath: "~/.gemini/config/mcp_config.json",
    fileName: "mcp_config.json",
    dirPlaceholder: "留空使用 ~/.gemini/config",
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

const readTools = [
  { name: "search_skills", desc: "按关键词、分类、标签检索本地技能库摘要" },
  { name: "get_skill", desc: "读取技能元信息与默认版本" },
  { name: "list_skill_versions", desc: "列出技能已保存的版本列表" },
  { name: "list_skill_files", desc: "列出指定版本下的文件目录" },
  { name: "read_skill_file", desc: "读取指定版本中的文本文件内容" },
  { name: "search_discovery_skills", desc: "在 skills.sh 检索公开技能" },
  { name: "get_project_recommendations", desc: "读取项目的现有技能推荐记录" },
  { name: "submit_project_recommendations", desc: "提交项目技能审计与推荐方案" },
] as const;

const gatedTools = [
  { name: "organize_skill_metadata", desc: "更新技能分类、用途与标签（需开启写权限）" },
] as const;

const mcpPrompts = [
  { name: "recommend_project_skills", desc: "分析当前项目并推荐适配技能" },
] as const;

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
  onNotice,
}: {
  initialConnection: McpConnection | null;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  onError: (error: string) => void;
  onNotice: (notice: string) => void;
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
  const [testRefreshCount, setTestRefreshCount] = useState(0);
  const [checkingConnection, setCheckingConnection] = useState(false);
  const [testSynced, setTestSynced] = useState(false);
  const [liveTools, setLiveTools] = useState<{ name: string; description?: string }[] | null>(null);
  const [showTools, setShowTools] = useState(false);
  const [statusRefreshCount, setStatusRefreshCount] = useState(0);
  const [refreshingStatus, setRefreshingStatus] = useState(false);
  const [writeEnabled, setWriteEnabled] = useState<boolean | null>(null);
  const [showSnippet, setShowSnippet] = useState(false);
  const [showDirectory, setShowDirectory] = useState(false);
  const [directoryDraft, setDirectoryDraft] = useState("");
  const [configPreview, setConfigPreview] = useState<{
    client: ClientId;
    label: string;
    directory: string;
    path: string;
    status: string;
    currentContent: string;
    nextContent: string;
    backupPath?: string;
  } | null>(null);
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
  const defaultDirectory = profile.supportsCheck ? profile.defaultPath.slice(0, -(profile.fileName.length + 1)) : "";
  const customDirectory = directories[client] ?? "";
  const checkedDirectory = checkedDirectories[client];
  const rawStatus = clientStatuses[client];
  const trimmedDraft = directoryDraft.trim();
  const draftInvalid = showDirectory && profile.supportsCheck && !!trimmedDraft && trimmedDraft !== defaultDirectory && !trimmedDraft.startsWith("/");
  const directoryInvalid = draftInvalid || (profile.supportsCheck && !!customDirectory.trim() && !customDirectory.trim().startsWith("/"));
  const configCurrent = profile.supportsCheck && checkedDirectory !== undefined && customDirectory.trim() === checkedDirectory && !configCheckError && !directoryInvalid;
  const configMatched = configCurrent && rawStatus === "match";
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
        setTestSynced(false);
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
    setShowDirectory(false);
    setConfigCheckError("");
    const nextProfile = clientProfiles.find((item) => item.id === next);
    if (nextProfile?.supportsCheck && checkedDirectories[next] === undefined) {
      void refreshClientConfig(next, directories[next] ?? "");
    }
  }

  async function changeMcp(enabled: boolean, port = mcpConnection?.port ?? mcpPort, okMessage?: string) {
    if (busy) return;
    setBusy(true);
    onError("");
    onNotice("");
    setTestSynced(false);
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
      if (okMessage) onNotice(okMessage);
    } catch (err) {
      onError(message(err));
    } finally {
      setBusy(false);
    }
  }

  async function rotateToken() {
    if (busy || !mcpConnection) return;
    const ok = await confirm({
      title: "轮换访问令牌？",
      message: "轮换后旧令牌立即失效，已配置的客户端需要重新复制配置才能继续连接。",
      confirmLabel: "确认轮换",
    });
    if (!ok) return;
    setBusy(true);
    onError("");
    onNotice("");
    setTestSynced(false);
    try {
      const result = await setSkillhubMcp<Partial<McpConnection>>({
        enabled: mcpConnection.enabled,
        port: mcpConnection.port,
        rotateToken: true,
      });
      setMcpConnection({
        enabled: !!result.enabled,
        running: !!result.running,
        port: result.port ?? mcpConnection.port,
        token: result.token ?? "",
        error: result.error,
        configStatus: result.configStatus,
        connectedClients: result.connectedClients ?? [],
      });
      setCheckedDirectories({});
      setClientStatuses({});
      setConfigCheckError("");
      onNotice("已轮换访问令牌，请点击“一键写入配置”或重新复制客户端配置。");
    } catch (err) {
      onError(message(err));
    } finally {
      setBusy(false);
    }
  }

  async function checkConnection() {
    if (busy || checkingConnection) return;
    setBusy(true);
    setCheckingConnection(true);
    setTestRefreshCount((count) => count + 1);
    onError("");
    try {
      const result = await testSkillhubMcp<{ status: string; tools?: { name: string; description?: string }[] }>({});
      const messages: Record<string, string> = {
        stopped: "服务未运行，请先启用 MCP 服务。",
        unavailable: "当前环境不支持 skillhub MCP。",
        authentication_failed: "服务认证失败，请重新测试；仍失败时检查服务配置。",
        timeout: "连接超时，请检查本机服务状态。",
        failed: "连接失败，请检查本机服务状态和端口。",
      };
      if (result.status === "ok") {
        setTestSynced(true);
        setLiveTools(result.tools ?? null);
      } else {
        setTestSynced(false);
        onError(messages[result.status] ?? "连接检查失败，请重试。");
      }
    } catch (err) {
      setTestSynced(false);
      onError(`连接检查失败：${message(err)}`);
    } finally {
      setBusy(false);
      setCheckingConnection(false);
    }
  }

  async function refreshConnectionStatus() {
    if (busy || refreshingStatus) return;
    setRefreshingStatus(true);
    setStatusRefreshCount((count) => count + 1);
    onError("");
    try {
      const trimmed = (directories[client] ?? "").trim();
      const result = await getSkillhubMcp<Partial<McpConnection>>(
        profile.supportsCheck && (!trimmed || trimmed.startsWith("/"))
          ? { client, configDirectory: trimmed }
          : {},
      );
      setMcpConnection((current) => mergeConnection(current, result));
    } catch (err) {
      onError(`刷新连接状态失败：${message(err)}`);
    } finally {
      setRefreshingStatus(false);
    }
  }

  async function previewClientConfigWrite() {
    if (busy || !profile.supportsCheck || directoryInvalid || !mcpConnection?.token) return;
    setBusy(true);
    onError("");
    onNotice("");
    const directory = customDirectory;
    try {
      const result = await previewSkillhubMcpConfig<{
        client?: string;
        path?: string;
        status?: string;
        currentContent?: string;
        nextContent?: string;
        backupPath?: string;
      }>({ client, configDirectory: directory });
      const status = result.status ?? "unavailable";
      if (status === "unchanged") {
        setCheckedDirectories((current) => ({ ...current, [client]: directory }));
        setClientStatuses((current) => ({ ...current, [client]: "match" }));
        onNotice(`${profile.label} 配置已与当前服务一致，无需写入。`);
        return;
      }
      if (status !== "create" && status !== "update") {
        const reason = status === "invalid"
          ? `配置文件 ${result.path ?? configFilePath} 格式无效，请修复或手动合并。`
          : status === "unsupported"
            ? `配置文件 ${result.path ?? configFilePath} 包含暂不支持自动改写的布局或注释，请复制下方配置手动合并。`
            : `无法读取或写入 ${result.path ?? configFilePath}，请检查路径与文件权限。`;
        onError(reason);
        return;
      }
      setConfigPreview({
        client,
        label: profile.label,
        directory,
        path: result.path ?? configFilePath,
        status,
        currentContent: result.currentContent ?? "",
        nextContent: result.nextContent ?? "",
        backupPath: result.backupPath,
      });
    } catch (err) {
      onError(`预览写入配置失败：${message(err)}`);
    } finally {
      setBusy(false);
    }
  }

  async function applyClientConfigWrite() {
    if (busy || !configPreview) return;
    setBusy(true);
    onError("");
    onNotice("");
    try {
      const result = await applySkillhubMcpConfig<{
        path?: string;
        configStatus?: string;
        backupPath?: string;
      }>({
        client: configPreview.client,
        configDirectory: configPreview.directory,
      });
      setCheckedDirectories((current) => ({ ...current, [configPreview.client]: configPreview.directory }));
      setClientStatuses((current) => ({ ...current, [configPreview.client]: result.configStatus ?? "match" }));
      setConfigCheckError("");
      setConfigPreview(null);
      onNotice(
        result.backupPath
          ? `已写入 ${configPreview.label} 配置（原配置已备份至 ${result.backupPath}）。`
          : `已写入 ${configPreview.label} 配置。`,
      );
    } catch (err) {
      onError(`写入配置失败：${message(err)}`);
    } finally {
      setBusy(false);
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
    onNotice("");
    try {
      await setMcpAccess({ metadataWriteEnabled: enabled });
      setWriteEnabled(enabled);
      onNotice(enabled ? "已开启 MCP 元数据写入权限。" : "已关闭 MCP 元数据写入权限。");
    } catch (err) {
      onError(message(err));
    } finally {
      setBusy(false);
    }
  }

  const descMap = new Map<string, string>([
    ...readTools.map((item) => [item.name, item.desc] as const),
    ...gatedTools.map((item) => [item.name, item.desc] as const),
  ]);
  const liveByName = new Map((liveTools ?? []).map((item) => [item.name, item]));
  const readonlyItems = readTools.map((item) => ({
    name: item.name,
    desc: descMap.get(item.name) ?? liveByName.get(item.name)?.description ?? item.desc,
  }));
  const gatedItems = gatedTools.map((item) => ({
    name: item.name,
    desc: descMap.get(item.name) ?? liveByName.get(item.name)?.description ?? item.desc,
  }));
  const extraTools = (liveTools ?? [])
    .filter((item) => !descMap.has(item.name))
    .map((item) => ({ name: item.name, desc: item.description ?? "" }));
  const totalToolCount = readonlyItems.length + gatedItems.length + extraTools.length;

  return (
    <div className="detail-layout has-sidebar">
      <div className="detail-main">
        <section className="mcp-connect-group" aria-labelledby="mcp-service-title">
          <div className="mcp-step-heading">
            <span className="mcp-step-number" aria-hidden="true">1</span>
            <h2 id="mcp-service-title"><span className="sr-only">第 1 步：</span>启动并测试服务</h2>
            <div className="mcp-heading-tools">
              <span className={`mcp-connected-pill${mcpConnection?.running ? " is-connected" : ""}`} role="status">
                <span className="mcp-status-dot" aria-hidden="true" />
                <span>{mcpConnection ? (mcpConnection.running ? "服务已启动" : "服务未运行") : "不可用"}</span>
              </span>
              {mcpConnection && (
                mcpConnection.running ? (
                  <button
                    type="button"
                    className="secondary icon-button mcp-refresh"
                    disabled={busy}
                    aria-busy={checkingConnection}
                    onClick={() => void checkConnection()}
                  >
                    <RefreshCw
                      key={testRefreshCount}
                      size={14}
                      strokeWidth={1.7}
                      className={`${testRefreshCount ? "is-rotating" : ""}${checkingConnection ? " is-loading" : ""}`}
                      aria-hidden="true"
                    />
                    <span>刷新</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void changeMcp(true, mcpConnection.port, "MCP 服务已启用。")}
                  >
                    {mcpConnection.enabled ? "重试启动" : "启用服务"}
                  </button>
                )
              )}
            </div>
          </div>
          {mcpConnection ? (
            <>
              <Failure error={mcpConnection.error ?? ""} />
              <button
                type="button"
                className="mcp-tools-toggle"
                aria-expanded={showTools}
                onClick={() => setShowTools((open) => !open)}
              >
                <ChevronRight size={14} className={showTools ? "is-open" : undefined} aria-hidden="true" />
                <span>工具与资源（{totalToolCount} 个工具 · {mcpPrompts.length} 个提示词）</span>
                {testSynced && (
                  <span className="mcp-tools-synced">
                    <Check size={12} aria-hidden="true" />
                    <span>已同步</span>
                  </span>
                )}
              </button>
              {showTools && (
                <ul className="mcp-tools-list">
                  {[...readonlyItems, ...extraTools].map((tool) => (
                    <li key={tool.name}>
                      <code>{tool.name}</code>
                      <span>{tool.desc}</span>
                      <span className="mcp-role-pill">只读</span>
                    </li>
                  ))}
                  {gatedItems.map((tool) => (
                    <li key={tool.name}>
                      <code>{tool.name}</code>
                      <span>{tool.desc}</span>
                      <span className={writeEnabled ? "mcp-role-pill is-on" : "mcp-role-pill"}>
                        {writeEnabled ? "受控 · 已开" : "受控 · 未开"}
                      </span>
                    </li>
                  ))}
                  {mcpPrompts.map((prompt) => (
                    <li key={prompt.name}>
                      <code>{prompt.name}</code>
                      <span>{prompt.desc}</span>
                      <span className="mcp-role-pill is-prompt">提示词</span>
                    </li>
                  ))}
                </ul>
              )}
              <details className="mcp-advanced">
                <summary>
                  <ChevronRight size={14} aria-hidden="true" />
                  <span>服务与权限设置</span>
                </summary>
                <div className="mcp-setting">
                  <div><strong>启用 MCP 服务</strong><p>skillhub 关闭后服务停止。</p></div>
                  <label>
                    <input
                      type="checkbox"
                      checked={mcpConnection.enabled}
                      disabled={busy}
                      onChange={(event) => void changeMcp(
                        event.target.checked,
                        mcpConnection.port,
                        event.target.checked ? "MCP 服务已启用。" : "MCP 服务已停用。",
                      )}
                    />
                    <span className="sr-only">启用 MCP 服务</span>
                  </label>
                </div>
                <div className="mcp-setting">
                  <div><strong>监听端口</strong><p>更改后需更新客户端配置。</p></div>
                  <form
                    className="mcp-connection-row"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (!busy && Number.isInteger(mcpPort) && mcpPort >= 1 && mcpPort <= 65535 && mcpPort !== mcpConnection.port) {
                        void changeMcp(mcpConnection.enabled, mcpPort, `监听端口已更新为 ${mcpPort}。`);
                      }
                    }}
                  >
                    <label>
                      <span className="sr-only">监听端口</span>
                      <input type="number" min="1" max="65535" value={mcpPort || ""} onChange={(event) => setMcpPort(Number(event.target.value))} />
                    </label>
                    <button type="submit" className="secondary" disabled={busy || !Number.isInteger(mcpPort) || mcpPort < 1 || mcpPort > 65535 || mcpPort === mcpConnection.port}>
                      保存
                    </button>
                  </form>
                </div>
                <div className="mcp-setting">
                  <div><strong>访问令牌（Bearer Token）</strong><p>含在客户端配置中；轮换后需重新复制配置。</p></div>
                  <div className="mcp-connection-row">
                    <CopyButton value={mcpConnection.token} label="复制" variant="secondary" disabled={!mcpConnection.token} />
                    <button type="button" className="secondary" disabled={busy || !mcpConnection.token} onClick={() => void rotateToken()}>
                      轮换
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
                  <span>刷新</span>
                </button>
              )}
            </div>
          </div>
          <div className="mcp-client-picker" role="tablist" aria-label="目标客户端">
            {clientProfiles.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={client === item.id}
                className={client === item.id ? "is-active" : undefined}
                onClick={() => selectClient(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
          {!profile.supportsCheck && (
            <p className="mcp-step-note">适用于支持 Streamable HTTP 的客户端（如 Copilot、OpenCode 等）；可展开下方配置查看地址与令牌，并按目标客户端格式手动加入配置。</p>
          )}
          {profile.supportsCheck && (configCheckError || (configCurrent && (rawStatus === "invalid" || rawStatus === "unreadable"))) && (
            <p className="mcp-step-note">
              {configCheckError ? configCheckError
                : rawStatus === "invalid" ? <>配置文件 <code>{configFilePath}</code> 格式无效，请检查后重试。</>
                  : <>无法读取 <code>{configFilePath}</code>，请检查文件路径和权限。</>}
            </p>
          )}
          <div className="mcp-snippet-card">
            <div className="mcp-snippet-header">
              {profile.supportsCheck && (showDirectory || directoryInvalid) ? (
                <div className={`mcp-directory-inline${directoryInvalid ? " is-invalid" : ""}`}>
                  <ChevronRight size={14} strokeWidth={1.8} className={`mcp-snippet-chevron${showSnippet ? " is-open" : ""}`} aria-hidden="true" />
                  <input
                    type="text"
                    value={directoryDraft}
                    placeholder={profile.dirPlaceholder}
                    disabled={busy}
                    autoFocus
                    aria-label="目录绝对路径"
                    aria-invalid={directoryInvalid}
                    aria-describedby={directoryInvalid ? "mcp-directory-error" : undefined}
                    onChange={(event) => {
                      const value = event.target.value;
                      const trimmed = value.trim();
                      setDirectoryDraft(value);
                      setConfigCheckError("");
                      if (!trimmed || trimmed === defaultDirectory) {
                        setDirectories((current) => ({ ...current, [client]: "" }));
                      } else if (trimmed.startsWith("/")) {
                        setDirectories((current) => ({ ...current, [client]: trimmed }));
                      }
                    }}
                    onBlur={() => {
                      if (!directoryInvalid) setShowDirectory(false);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        setDirectoryDraft(customDirectory || defaultDirectory);
                        setShowDirectory(false);
                        return;
                      }
                      if (event.key === "Enter" && !directoryInvalid) {
                        setShowDirectory(false);
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="mcp-directory-icon-btn"
                    aria-label="完成"
                    title="完成"
                    disabled={directoryInvalid}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => setShowDirectory(false)}
                  >
                    <Check size={14} strokeWidth={1.8} aria-hidden="true" />
                  </button>
                </div>
              ) : (
                <div className="mcp-snippet-path">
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
                  {profile.supportsCheck && (
                    <button
                      type="button"
                      className="mcp-directory-icon-btn"
                      aria-expanded={false}
                      aria-label="更改配置目录"
                      title="更改配置目录"
                      onClick={() => {
                        setDirectoryDraft(customDirectory || defaultDirectory);
                        setShowDirectory(true);
                      }}
                    >
                      <Pencil size={13} strokeWidth={1.7} aria-hidden="true" />
                    </button>
                  )}
                </div>
              )}
              <div className="mcp-snippet-actions">
                {profile.supportsCheck && mcpConnection && (
                  <button
                    type="button"
                    className={mcpConnection.running && !configMatched ? undefined : "secondary"}
                    disabled={busy || refreshingConfig || directoryInvalid || !mcpConnection.token}
                    onClick={() => void previewClientConfigWrite()}
                  >
                    {configMatched ? "重新写入配置" : "一键写入配置"}
                  </button>
                )}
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
                    label="复制配置"
                    variant={mcpConnection.running && !configMatched && !profile.supportsCheck ? "primary" : "secondary"}
                    withIcon
                    disabled={!mcpConnection.token}
                  />
                )}
              </div>
            </div>
            {profile.supportsCheck && directoryInvalid && (
              <p id="mcp-directory-error" role="alert" className="error-text mcp-directory-error">请填写绝对路径。</p>
            )}
            {showSnippet && mcpConnection?.token && (
              <pre className="copy-command mcp-snippet-code" tabIndex={0}><code>{configSnippet}</code></pre>
            )}
          </div>
          <p className="mcp-step-note">
            {profile.supportsCheck
              ? `请将配置合并写入上方文件（已有同名条目时更新），或直接发给 ${profile.label} 让其合并写入；配置含访问令牌，请妥善保存。`
              : "配置含访问令牌，请妥善保存。"}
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
              <button
                type="button"
                className="secondary icon-button mcp-refresh"
                disabled={busy || refreshingStatus}
                aria-busy={refreshingStatus}
                onClick={() => void refreshConnectionStatus()}
              >
                <RefreshCw
                  key={statusRefreshCount}
                  size={14}
                  strokeWidth={1.7}
                  className={`${statusRefreshCount ? "is-rotating" : ""}${refreshingStatus ? " is-loading" : ""}`}
                  aria-hidden="true"
                />
                <span>刷新</span>
              </button>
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
        </section>
      </div>

      <aside className="page-detail-sidebar" aria-label="连接信息">
        <h2>连接信息</h2>
        <dl className="detail-facts">
          {mcpConnection && (
            <>
              <dt>服务地址</dt>
              <dd>
                <code>{mcpUrl}</code>
                <div><CopyButton value={mcpUrl} label="复制地址" /></div>
              </dd>
            </>
          )}
          <dt>已接入客户端</dt>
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
        </dl>
      </aside>

      {configPreview && (
        <Dialog
          workflow
          title={configPreview.status === "create" ? `创建 ${configPreview.label} 配置文件` : `写入 ${configPreview.label} 配置`}
          onClose={() => { if (!busy) setConfigPreview(null); }}
          disableClose={busy}
        >
          <div className="dialog-summary">
            <div className="dialog-summary-meta">
              <strong>目标文件</strong>
              <code>{configPreview.path}</code>
            </div>
            {configPreview.backupPath && (
              <div className="dialog-summary-meta">
                <strong>自动备份</strong>
                <code>{configPreview.backupPath}</code>
              </div>
            )}
          </div>
          <p className="hint">删除：原文件 · 新增：写入后配置</p>
          <TextDiffViewer
            label={`${configPreview.path} 的变更差异`}
            oldValue={configPreview.currentContent}
            newValue={configPreview.nextContent}
          />
          <div className="dialog-actions">
            <button type="button" className="secondary" disabled={busy} onClick={() => setConfigPreview(null)}>取消</button>
            <button type="button" disabled={busy} onClick={() => void applyClientConfigWrite()}>确认写入</button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
