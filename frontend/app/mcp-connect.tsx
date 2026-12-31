import { Check, ChevronRight, Pencil, RefreshCw, SlidersHorizontal } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { applySkillhubMcpConfig, getMcpAccess, getSkillhubMcp, previewSkillhubMcpConfig, setMcpAccess, setSkillhubMcp, testSkillhubMcp } from "@/generated/api-client";
import { t as translateGlobal, type TranslationKey } from "@/i18n";
import { useI18n } from "@/i18n/context";
import { message } from "./library-api";
import { TextDiffViewer } from "./compare-panel";
import { CopyButton, Dialog, Failure, type ConfirmOptions } from "./skill-ui";
import { userPresets } from "./workspace-presets";

const clientPresetById = new Map<string, (typeof userPresets)[number]>(userPresets.map((preset) => [preset.id, preset]));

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

type ClientId = "codex" | "claude" | "gemini" | "antigravity" | "cursor" | "copilot" | "opencode" | "workbuddy" | "qwen" | "qoder" | "trae" | "cline" | "roo" | "other";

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
    id: "copilot",
    label: "GitHub Copilot",
    supportsCheck: true,
    defaultPath: "~/.copilot/mcp-config.json",
    fileName: "mcp-config.json",
    dirPlaceholder: "留空使用 ~/.copilot",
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
  {
    id: "opencode",
    label: "OpenCode",
    supportsCheck: true,
    defaultPath: "~/.config/opencode/opencode.json",
    fileName: "opencode.json",
    dirPlaceholder: "留空使用 ~/.config/opencode",
    snippet: (url, token) => JSON.stringify({
      mcp: {
        servers: {
          skillhub: {
            type: "remote",
            url,
            oauth: false,
            headers: { Authorization: `Bearer ${token}` },
          },
        },
      },
    }, null, 2),
    cliCommand: (url, token) => `opencode mcp add skillhub --url ${url} --header "Authorization=Bearer ${token}"`,
  },
  {
    id: "workbuddy",
    label: "WorkBuddy",
    supportsCheck: true,
    defaultPath: "~/.workbuddy/mcp.json",
    fileName: "mcp.json",
    dirPlaceholder: "留空使用 ~/.workbuddy",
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
  {
    id: "trae",
    label: "Trae",
    isIde: true,
    supportsCheck: true,
    defaultPath: "~/Library/Application Support/Trae/User/mcp.json",
    fileName: "mcp.json",
    dirPlaceholder: "留空使用 ~/Library/Application Support/Trae/User",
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
    id: "qoder",
    label: "Qoder",
    isIde: true,
    supportsCheck: true,
    defaultPath: "~/.qoder/settings.json",
    fileName: "settings.json",
    dirPlaceholder: "留空使用 ~/.qoder",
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
  {
    id: "qwen",
    label: "Qwen Code",
    supportsCheck: true,
    defaultPath: "~/.qwen/settings.json",
    fileName: "settings.json",
    dirPlaceholder: "留空使用 ~/.qwen",
    snippet: (url, token) => JSON.stringify({
      mcpServers: {
        skillhub: {
          httpUrl: url,
          headers: { Authorization: `Bearer ${token}` },
        },
      },
    }, null, 2),
    cliCommand: (url, token) => `qwen mcp add --transport http --header "Authorization: Bearer ${token}" skillhub ${url}`,
  },
  {
    id: "cline",
    label: "Cline",
    isIde: true,
    supportsCheck: true,
    defaultPath: "~/.cline/data/settings/cline_mcp_settings.json",
    fileName: "cline_mcp_settings.json",
    dirPlaceholder: "留空使用 ~/.cline/data/settings",
    snippet: (url, token) => JSON.stringify({
      mcpServers: {
        skillhub: {
          type: "streamableHttp",
          url,
          headers: { Authorization: `Bearer ${token}` },
        },
      },
    }, null, 2),
  },
  {
    id: "roo",
    label: "Roo Code",
    isIde: true,
    supportsCheck: true,
    defaultPath: "~/Library/Application Support/Code/User/globalStorage/rooveterinaryinc.roo-cline/settings/mcp_settings.json",
    fileName: "mcp_settings.json",
    dirPlaceholder: "留空使用 VS Code Roo Code 全局目录",
    snippet: (url, token) => JSON.stringify({
      mcpServers: {
        skillhub: {
          type: "streamable-http",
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
  { name: "search_skills", descKey: "mcp.searchSkills" },
  { name: "list_skill_facets", descKey: "mcp.listFacets" },
  { name: "get_skill", descKey: "mcp.getSkill" },
  { name: "list_skill_versions", descKey: "mcp.listVersions" },
  { name: "list_skill_files", descKey: "mcp.listFiles" },
  { name: "read_skill_file", descKey: "mcp.readFile" },
  { name: "search_discovery_skills", descKey: "mcp.searchDiscovery" },
  { name: "get_project_recommendations", descKey: "mcp.getRecommendations" },
  { name: "submit_project_recommendations", descKey: "mcp.submitRecommendations" },
] as const;

const gatedTools = [
  { name: "organize_skill_metadata", descKey: "mcp.organize" },
] as const;

const mcpPrompts = [
  { name: "recommend_project_skills", descKey: "mcp.promptRecommendations" },
] as const;

function getConfigBadgeLabel({
  directoryInvalid,
  configCheckError,
  refreshingConfig,
  configCurrent,
  configMatched,
  rawStatus,
  t,
}: {
  directoryInvalid: boolean;
  configCheckError: string;
  refreshingConfig: boolean;
  configCurrent: boolean;
  configMatched: boolean;
  rawStatus?: string;
  t: (key: TranslationKey) => string;
}) {
  if (directoryInvalid) return t("mcpc.badge.invalidDir");
  if (configCheckError) return t("mcpc.badge.checkFailed");
  if (refreshingConfig) return t("mcpc.badge.checking");
  if (!configCurrent) return t("mcpc.badge.pendingRefresh");
  if (configMatched) return t("mcpc.badge.configured");
  switch (rawStatus) {
    case "missing":
      return t("mcpc.badge.missing");
    case "mismatch":
      return t("mcpc.badge.mismatch");
    case "invalid":
      return t("mcpc.badge.invalidFormat");
    case "unreadable":
      return t("mcpc.badge.unreadable");
    case "unsupported":
      return t("mcpc.badge.manual");
    default:
      return t("mcpc.badge.checkFailed");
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
  if (Number.isNaN(seconds) || seconds < 60) return translateGlobal("stats.time.justNow");
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return translateGlobal("stats.time.minutesAgo", { count: minutes });
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? translateGlobal("stats.time.hoursAgo", { count: hours }) : translateGlobal("stats.time.daysAgo", { count: Math.floor(hours / 24) });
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
  const { t } = useI18n();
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
  const [statusRefreshCount, setStatusRefreshCount] = useState(0);
  const [refreshingStatus, setRefreshingStatus] = useState(false);
  const [writeEnabled, setWriteEnabled] = useState<boolean | null>(null);
  const [showSnippet, setShowSnippet] = useState(false);
  const [showDirectory, setShowDirectory] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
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
  const clientName = profile.id === "other" ? t("mcp.otherClient") : profile.label;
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
  const maskedCliCommand = mcpConnection && profile.cliCommand ? profile.cliCommand(mcpUrl, "••••••••") : "";

  const connectedClients = mcpConnection?.connectedClients ?? [];
  const matchedConnected = connectedClients.find((item) => (
    client === "other" ? !matchClientId(item.name) : matchClientId(item.name) === client
  ));

  const connected = !!mcpConnection?.running && (matchedConnected?.activeCount ?? 0) > 0;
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
      if (!controller.signal.aborted) setConfigCheckError(t("mcp.checkError", { error: message(err) }));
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
      title: t("mcp.rotateTitle"),
      message: t("mcp.rotateMessage"),
      confirmLabel: t("mcp.rotateConfirm"),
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
      onNotice(t("mcp.rotateNotice"));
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
        stopped: t("mcp.stopped"),
        unavailable: t("mcp.unavailable"),
        authentication_failed: t("mcp.authFailed"),
        timeout: t("mcp.timeout"),
        failed: t("mcp.failed"),
      };
      if (result.status === "ok") {
        onNotice(t("mcp.serviceOk"));
        setTestSynced(true);
        setLiveTools(result.tools ?? null);
      } else {
        setTestSynced(false);
        onError(messages[result.status] ?? t("mcp.testFailed"));
      }
    } catch (err) {
      setTestSynced(false);
      onError(t("mcp.testError", { error: message(err) }));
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
      onError(t("mcp.refreshError", { error: message(err) }));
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
        onNotice(t("mcp.alreadyMatched", { name: profile.label }));
        return;
      }
      if (status !== "create" && status !== "update") {
        const reason = status === "invalid"
          ? t("mcp.invalidConfig", { path: result.path ?? configFilePath })
          : status === "unsupported"
            ? t("mcp.unsupportedConfig", { path: result.path ?? configFilePath })
            : t("mcp.ioError", { path: result.path ?? configFilePath });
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
      onError(t("mcpc.error.previewFailed", { error: message(err) }));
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
      onNotice(t("mcpc.notice.saved", {
        name: configPreview.label,
        backup: result.backupPath ? t("mcpc.notice.backedUp") : "",
      }));
    } catch (err) {
      onError(t("mcpc.error.applyFailed", { error: message(err) }));
    } finally {
      setBusy(false);
    }
  }

  async function changeWriteAccess(enabled: boolean) {
    if (busy) return;
    if (enabled) {
      const ok = await confirm({
        title: t("mcpc.service.writeConfirmTitle"),
        message: t("mcpc.service.writeConfirmMsg"),
        confirmLabel: t("mcpc.service.writeConfirmLabel"),
      });
      if (!ok) return;
    }
    setBusy(true);
    onError("");
    onNotice("");
    try {
      await setMcpAccess({ metadataWriteEnabled: enabled });
      setWriteEnabled(enabled);
      onNotice(enabled ? t("mcpc.service.writeOnNotice") : t("mcpc.service.writeOffNotice"));
    } catch (err) {
      onError(message(err));
    } finally {
      setBusy(false);
    }
  }

  const descMap = new Map<string, string>([
    ...readTools.map((item) => [item.name, t(item.descKey)] as const),
    ...gatedTools.map((item) => [item.name, t(item.descKey)] as const),
  ]);
  const liveByName = new Map((liveTools ?? []).map((item) => [item.name, item]));
  const readonlyItems = readTools.map((item) => ({
    name: item.name,
    desc: descMap.get(item.name) ?? liveByName.get(item.name)?.description ?? t(item.descKey),
  }));
  const gatedItems = gatedTools.map((item) => ({
    name: item.name,
    desc: descMap.get(item.name) ?? liveByName.get(item.name)?.description ?? t(item.descKey),
  }));
  const extraTools = (liveTools ?? [])
    .filter((item) => !descMap.has(item.name))
    .map((item) => ({ name: item.name, desc: item.description ?? "" }));
  const totalToolCount = readonlyItems.length + gatedItems.length + extraTools.length;

  const servicePanel = (
    <section className="mcp-connect-group" aria-labelledby="mcp-service-title">
      <div className="mcp-step-heading">
        <h2 id="mcp-service-title">{t("mcpc.service.title")}</h2>
        <div className="mcp-heading-tools">
          <span className={`mcp-connected-pill${mcpConnection?.running ? " is-connected" : ""}`} role="status">
            <span className="mcp-status-dot" aria-hidden="true" />
            <span>{mcpConnection ? (mcpConnection.running ? t("mcpc.service.running") : t("mcpc.service.stopped")) : t("mcpc.service.unavailable")}</span>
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
                <span>{t("mcpc.service.test")}</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => void changeMcp(true, mcpConnection.port, t("mcpc.service.enabledNotice"))}
              >
                {mcpConnection.enabled ? t("mcpc.service.retryStart") : t("mcpc.service.enable")}
              </button>
            )
          )}
        </div>
      </div>
      {mcpConnection ? (
        <>
          <Failure error={mcpConnection.error ?? ""} />
          <p className="mcp-step-note">{t("mcpc.service.keepRunning")}{writeEnabled && t("mcpc.service.writeAllowedNote")}</p>
          <details className="mcp-advanced">
            <summary>
              <ChevronRight size={14} aria-hidden="true" />
              {t("mcpc.service.toolsSummary", { tools: totalToolCount, prompts: mcpPrompts.length })}
              {testSynced && <span className="mcp-tools-synced"><Check size={12} aria-hidden="true" />{t("mcpc.service.synced")}</span>}
            </summary>
            <ul className="mcp-tools-list">
              {[...readonlyItems, ...extraTools].map((tool) => (
                <li key={tool.name}>
                  <code>{tool.name}</code>
                  <span>{tool.desc}</span>
                  <span className="mcp-role-pill">{t("mcpc.service.roleReadonly")}</span>
                </li>
              ))}
              {gatedItems.map((tool) => (
                <li key={tool.name}>
                  <code>{tool.name}</code>
                  <span>{tool.desc}</span>
                  <span className={writeEnabled ? "mcp-role-pill is-on" : "mcp-role-pill"}>
                    {writeEnabled ? t("mcpc.service.roleGatedOn") : t("mcpc.service.roleGatedOff")}
                  </span>
                </li>
              ))}
              {mcpPrompts.map((prompt) => (
                <li key={prompt.name}>
                  <code>{prompt.name}</code>
                  <span>{t(prompt.descKey)}</span>
                  <span className="mcp-role-pill is-prompt">{t("mcpc.service.rolePrompt")}</span>
                </li>
              ))}
            </ul>
          </details>
          <details className="mcp-advanced">
            <summary>
              <ChevronRight size={14} aria-hidden="true" />
              <span>{t("mcpc.service.settingsSummary")}</span>
            </summary>
            <div className="mcp-setting">
              <div><strong>{t("mcpc.service.enableLabel")}</strong><p>{t("mcpc.service.enableHint")}</p></div>
              <label>
                <input
                  type="checkbox"
                  checked={mcpConnection.enabled}
                  disabled={busy}
                  onChange={(event) => void changeMcp(
                    event.target.checked,
                    mcpConnection.port,
                    event.target.checked ? t("mcpc.service.enabledNotice") : t("mcpc.service.disabledNotice"),
                  )}
                />
                <span className="sr-only">{t("mcpc.service.enableLabel")}</span>
              </label>
            </div>
            <div className="mcp-setting">
              <div><strong>{t("mcpc.service.portLabel")}</strong><p>{t("mcpc.service.portHint")}</p></div>
              <form
                className="mcp-connection-row"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!busy && Number.isInteger(mcpPort) && mcpPort >= 1 && mcpPort <= 65535 && mcpPort !== mcpConnection.port) {
                    void changeMcp(mcpConnection.enabled, mcpPort, t("mcpc.service.portUpdated", { port: mcpPort }));
                  }
                }}
              >
                <label>
                  <span className="sr-only">{t("mcpc.service.portLabel")}</span>
                  <input type="number" min="1" max="65535" value={mcpPort || ""} onChange={(event) => setMcpPort(Number(event.target.value))} />
                </label>
                <button type="submit" className="secondary" disabled={busy || !Number.isInteger(mcpPort) || mcpPort < 1 || mcpPort > 65535 || mcpPort === mcpConnection.port}>
                  {t("mcpc.service.save")}
                </button>
              </form>
            </div>
            <div className="mcp-setting">
              <div><strong>{t("mcpc.service.tokenLabel")}</strong><p>{t("mcpc.service.tokenHint")}</p></div>
              <div className="mcp-connection-row">
                <CopyButton value={mcpConnection.token} label={t("mcpc.service.copy")} variant="secondary" disabled={!mcpConnection.token} />
                <button type="button" className="secondary" disabled={busy || !mcpConnection.token} onClick={() => void rotateToken()}>
                  {t("mcpc.service.rotateToken")}
                </button>
              </div>
            </div>
            {writeEnabled !== null && (
              <div className="mcp-setting">
                <div><strong>{t("mcpc.service.writeAccessLabel")}</strong><p>{t("mcpc.service.writeAccessHint")}</p></div>
                <label>
                  <input type="checkbox" checked={writeEnabled} disabled={busy} onChange={(event) => void changeWriteAccess(event.target.checked)} />
                  <span className="sr-only">{t("mcpc.service.writeAccessLabel")}</span>
                </label>
              </div>
            )}
          </details>
        </>
      ) : <p className="hint">{t("mcpc.service.statusLoadError")}</p>}
    </section>
  );

  return (
    <div className="assistant-connection">
      <div className="detail-main">
        {!mcpConnection?.running && servicePanel}
        <section className="mcp-connect-group" aria-labelledby="mcp-config-title">
          <div className="mcp-step-heading">
            <h2 id="mcp-config-title">{t("mcpc.client.title")}</h2>
            <div className="mcp-heading-tools">
              <span className={`mcp-connected-pill${configMatched ? " is-connected" : ""}`} role="status">
                <span className="mcp-status-dot" aria-hidden="true" />
                <span>
                  {!profile.supportsCheck
                    ? t("mcpc.badge.manual")
                    : getConfigBadgeLabel({
                      directoryInvalid,
                      configCheckError,
                      refreshingConfig,
                      configCurrent,
                      configMatched,
                      rawStatus,
                      t,
                    })}
                </span>
              </span>
              {profile.supportsCheck && (
                <button type="button" className="secondary icon-button mcp-refresh" disabled={busy || refreshingConfig || directoryInvalid} aria-busy={refreshingConfig} onClick={() => void refreshClientConfig(client)}>
                  <RefreshCw key={refreshCount} className={`${refreshCount ? "is-rotating" : ""}${refreshingConfig ? " is-loading" : ""}`} size={14} strokeWidth={1.7} aria-hidden="true" />
                  <span>{t("mcpc.client.checkSettings")}</span>
                </button>
              )}
            </div>
          </div>
          <div className="preset-grid mcp-client-grid" role="tablist" aria-label={t("mcpc.client.title")}>
            {clientProfiles.map((item) => {
              const preset = clientPresetById.get(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={client === item.id}
                  disabled={busy}
                  onClick={() => selectClient(item.id)}
                >
                  {preset
                    ? <img className={"monochrome" in preset ? "workspace-brand-monochrome" : undefined} src={preset.icon} alt="" />
                    : <SlidersHorizontal size={18} strokeWidth={1.7} aria-hidden="true" />}
                  <span>{item.id === "other" ? t("mcpc.client.other") : item.label}</span>
                </button>
              );
            })}
          </div>
          {profile.supportsCheck && mcpConnection && (
            <div className="assistant-setup">
              <p className="mcp-step-note">
                {!mcpConnection.running ? t("mcpc.client.startServiceFirst") : configMatched ? t("mcpc.client.ready", { name: clientName }) : t("mcpc.client.confirmHint")}
              </p>
              {!configMatched && (
                <button type="button" disabled={busy || refreshingConfig || directoryInvalid || !mcpConnection.running || !mcpConnection.token} onClick={() => void previewClientConfigWrite()}>
                  {t("mcpc.client.connectBtn", { name: clientName })}
                </button>
              )}
            </div>
          )}
          {profile.supportsCheck && (configCheckError || (configCurrent && (rawStatus === "invalid" || rawStatus === "unreadable"))) && (
            <p className="mcp-step-note">
              {configCheckError ? configCheckError
                : rawStatus === "invalid" ? <>{t("mcpc.client.invalidFile")}<code>{configFilePath}</code>{t("mcpc.client.invalidFileEnd")}</>
                  : <>{t("mcpc.client.unreadableFile")}<code>{configFilePath}</code>{t("mcpc.client.unreadableFileEnd")}</>}
            </p>
          )}
          <details
            className="disclosure assistant-manual"
            open={manualOpen || !profile.supportsCheck || directoryInvalid}
            onToggle={(event) => {
              if (profile.supportsCheck && !directoryInvalid) {
                setManualOpen(event.currentTarget.open);
              }
            }}
          >
            <summary>{profile.supportsCheck ? t("mcpc.manual.summaryAuto") : t("mcpc.manual.summaryOther")}</summary>
            {!profile.supportsCheck && <p className="hint">{t("mcpc.manual.otherHint")}</p>}
            <div className="mcp-snippet-card">
              <div className="mcp-snippet-header">
                {profile.supportsCheck && (showDirectory || directoryInvalid) ? (
                  <div className={`mcp-directory-inline${directoryInvalid ? " is-invalid" : ""}`}>
                    <ChevronRight size={14} strokeWidth={1.8} className={`mcp-snippet-chevron${showSnippet ? " is-open" : ""}`} aria-hidden="true" />
                    <input
                      type="text"
                      value={directoryDraft}
                      placeholder={profile.id === "roo" ? t("mcp.rooPath") : profile.dirPlaceholder.startsWith("留空使用 ") ? t("mcp.defaultPath", { path: profile.dirPlaceholder.slice(5) }) : profile.dirPlaceholder}
                      disabled={busy}
                      autoFocus
                      aria-label={t("mcpc.manual.dirAria")}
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
                      aria-label={t("mcpc.manual.done")}
                      title={t("mcpc.manual.done")}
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
                      {profile.supportsCheck ? <code>{configFilePath}</code> : <span>{t("mcpc.manual.genericConfig")}</span>}
                    </button>
                    {profile.supportsCheck && (
                      <button
                        type="button"
                        className="mcp-directory-icon-btn"
                        aria-expanded={false}
                        aria-label={t("mcpc.manual.changeDir")}
                        title={t("mcpc.manual.changeDir")}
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
                  {configMatched && mcpConnection && (
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy || refreshingConfig || directoryInvalid || !mcpConnection.token}
                      onClick={() => void previewClientConfigWrite()}
                    >
                      {t("mcpc.manual.rewriteConfig")}
                    </button>
                  )}
                  {cliCommand && (
                    <CopyButton
                      value={cliCommand}
                      label={t("mcpc.manual.copyCli")}
                      variant="secondary"
                      disabled={!mcpConnection?.token}
                    />
                  )}
                  {mcpConnection && (
                    <CopyButton
                      value={configSnippet}
                      label={t("mcpc.manual.copyConfig")}
                      variant={mcpConnection.running && !configMatched && !profile.supportsCheck ? "primary" : "secondary"}
                      withIcon
                      disabled={!mcpConnection.token}
                    />
                  )}
                </div>
              </div>
              {profile.supportsCheck && directoryInvalid && (
                <p id="mcp-directory-error" role="alert" className="error-text mcp-directory-error">{t("mcpc.manual.absPathError")}</p>
              )}
              {showSnippet && mcpConnection?.token && (
                <pre className="copy-command mcp-snippet-code" tabIndex={0}><code>{configSnippet}</code></pre>
              )}
              {maskedCliCommand && mcpConnection?.token && (
                <div className="mcp-cli-preview">
                  <p className="hint">{t("mcpc.manual.cliHint")}</p>
                  <pre className="copy-command mcp-snippet-code" tabIndex={0}><code>{maskedCliCommand}</code></pre>
                </div>
              )}
            </div>
            <p className="hint">{t("mcpc.manual.secretWarning")}</p>
          </details>
        </section>

        <section className="mcp-connect-group" aria-labelledby="mcp-verify-title">
          <div className="mcp-step-heading">
            <h2 id="mcp-verify-title">{t("mcpc.status.title")}</h2>
            <div className="mcp-heading-tools">
              <span className={`mcp-connected-pill${connected ? " is-connected" : ""}`} role="status">
                <span className="mcp-status-dot" aria-hidden="true" />
                <span>
                  {matchedConnected
                    ? (connected
                      ? `${t("mcpc.status.connected", { name: clientName })}${(matchedConnected.activeCount ?? 0) > 1 ? ` (${matchedConnected.activeCount})` : ""}`
                      : t("mcpc.status.recent", { name: clientName, time: formatRelativeTime(matchedConnected.lastSeenAt) }))
                    : t("mcpc.status.notConnected", { name: clientName })}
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
                <span>{t("mcpc.status.refresh")}</span>
              </button>
            </div>
          </div>
          <p className="mcp-step-note">
            {connected ? (
              <>{t("mcpc.status.connectedHintPrefix")}<Link to="/discover/recommendations">{t("mcpc.status.recommendationsLink")}</Link>{t("common.sentenceEnd")}</>
            ) : !mcpConnection?.running ? t("mcpc.status.stoppedHint") : profile.supportsCheck && !configMatched
              ? t("mcpc.status.finishConfigHint")
              : t("mcpc.status.openNewChatHint", { name: clientName, restart: profile.isIde ? t("mcpc.status.reloadOrRestart") : "" })}
          </p>
        </section>
        {mcpConnection?.running && servicePanel}
      </div>

      <details className="disclosure assistant-info">
        <summary>{t("mcpc.info.summary")}</summary>
        <dl className="detail-facts">
          {mcpConnection && (
            <>
              <dt>{t("mcpc.info.url")}</dt>
              <dd>
                <code>{mcpUrl}</code>
                <div><CopyButton value={mcpUrl} label={t("mcpc.info.copyUrl")} /></div>
              </dd>
            </>
          )}
          <dt>{t("mcpc.info.clients")}</dt>
          <dd>
            {connectedClients.length === 0 ? (
              <span className="hint">{t("mcpc.info.none")}</span>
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
      </details>

      {configPreview && (
        <Dialog
          workflow
          title={t("mcpc.preview.title", { name: configPreview.label })}
          onClose={() => { if (!busy) setConfigPreview(null); }}
          disableClose={busy}
        >
          <div className="form-stack">
            <p>
              {t("mcpc.preview.intro", {
                action: configPreview.status === "create" ? t("mcpc.preview.actionCreate") : t("mcpc.preview.actionUpdate"),
                name: configPreview.label,
              })}
              {configPreview.backupPath && t("mcpc.preview.backupNote")}
            </p>
            <p className="hint">
              {t("mcpc.preview.accessPrefix")}
              {writeEnabled === null ? t("mcpc.preview.accessUnknown") : writeEnabled ? t("mcpc.preview.accessOn") : t("mcpc.preview.accessOff")}
            </p>
            <details className="disclosure connection-preview">
              <summary>{t("mcpc.preview.diffSummary")}</summary>
              <div className="dialog-summary">
                <div className="dialog-summary-meta">
                  <strong>{t("mcpc.preview.targetFile")}</strong>
                  <code>{configPreview.path}</code>
                </div>
                {configPreview.backupPath && (
                  <div className="dialog-summary-meta">
                    <strong>{t("mcpc.preview.autoBackup")}</strong>
                    <code>{configPreview.backupPath}</code>
                  </div>
                )}
              </div>
              <p className="hint">{t("mcpc.preview.diffHint")}</p>
              <TextDiffViewer
                label={t("mcpc.preview.diffLabel", { path: configPreview.path })}
                oldValue={configPreview.currentContent}
                newValue={configPreview.nextContent}
              />
            </details>
            <div className="dialog-actions">
              <button type="button" className="secondary" disabled={busy} onClick={() => setConfigPreview(null)}>{t("common.cancel")}</button>
              <button type="button" disabled={busy} onClick={() => void applyClientConfigWrite()}>{t("mcpc.preview.confirm")}</button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
