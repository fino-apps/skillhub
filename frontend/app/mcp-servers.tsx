import { getLocale, t, type TranslationKey } from "@/i18n";
import { Info, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { applyMcpSync, deleteMcpServer, deleteMcpSyncBackup, importMcpCandidate, keepMcpSyncConflict, listMcpServers, listMcpSyncHistory, previewMcpSync, restoreMcpSync, saveMcpServer, scanMcpClients, testMcpServer } from "@/generated/api-client";
import { message } from "./library-api";
import { Loading } from "./loading";
import { Dialog, Failure, Menu, SearchInput, type ConfirmOptions } from "./skill-ui";

type Server = { id: string; name: string; transport: string; command?: string; args?: string[]; url?: string; description?: string; envNames?: string[]; headerNames?: string[] };
type Variable = { name: string; value?: string; saved?: boolean };
type Draft = { id: string; name: string; transport: string; command: string; args: string; url: string; description: string; variables: Variable[] };
type TestResult = { id: string; status: string; testedAt: Date; tools?: { name: string; description?: string }[] };
type Candidate = { token?: string; name: string; transport?: string; command?: string; url?: string; argCount?: number; envNames?: string[]; headerNames?: string[]; unsupported?: string[] };
type Source = { client: string; path: string; status: string; candidates?: Candidate[] };
type SyncTarget = { client: string; path: string; status: string; changedFields?: string[]; backupDirectory?: string };
type SyncPlan = { server: Server; remove: boolean; token?: string; targets: SyncTarget[]; results?: { client: string; status: string; operationId?: string }[] };
type SyncHistory = { server: Server; operations: { client: string; path: string; status: string; operationId: string; createTime?: string; backupAvailable?: boolean; restoreAvailable?: boolean }[]; nextBeforeOperationId?: string };

const syncLabels: Record<string, TranslationKey> = {
  "add": "servers.field.add",
  "update": "servers.field.update",
  "remove": "servers.field.remove",
  "unchanged": "servers.field.unchanged",
  "takeover": "servers.field.takeover",
  "unmanaged": "servers.field.unmanaged",
  "modified": "servers.field.modified",
  "conflict": "servers.field.conflict",
  "unavailable": "servers.field.unavailable",
  "unsupported": "servers.field.unsupported",
  "recovery_required": "servers.field.recovery_required",
  "backup_full": "servers.field.backup_full",
  "complete": "servers.field.complete",
  "failed": "servers.field.failed",
};
const syncFields: Record<string, TranslationKey> = {
  "command": "servers.field.command",
  "args": "servers.field.args",
  "url": "servers.field.url",
  "env": "servers.field.env",
  "headers": "servers.field.headers",
};
const unsupportedLabels: Record<string, TranslationKey> = {
  "无效的服务配置": "servers.field.invalidServiceConfig",
  "配置字段无效": "servers.field.invalidConfigFields",
  "env_http_headers": "servers.field.env_http_headers",
  "env_vars": "servers.field.env_vars",
  "startup_timeout_sec": "servers.field.startup_timeout_sec",
  "transport": "servers.field.transport",
  "transport fields": "servers.field.transport_fields",
  "args": "servers.field.args",
  "url": "servers.field.url",
};

function localizedLabel(labels: Record<string, TranslationKey>, value: string) {
  const key = labels[value];
  return key ? t(key) : value;
}

const supportedSyncClients = [
  "codex",
  "claude",
  "gemini",
  "antigravity",
  "cursor",
  "copilot",
  "opencode",
  "workbuddy",
  "qwen",
  "qoder",
  "trae",
  "cline",
  "roo",
] as const;

const clientLabels: Record<string, string> = {
  codex: "Codex",
  claude: "Claude Code",
  gemini: "Gemini CLI",
  antigravity: "Antigravity",
  cursor: "Cursor",
  copilot: "GitHub Copilot",
  opencode: "OpenCode",
  workbuddy: "WorkBuddy",
  qwen: "Qwen Code",
  qoder: "Qoder",
  trae: "Trae",
  cline: "Cline",
  roo: "Roo Code",
};

const emptyDraft = (): Draft => ({ id: "", name: "", transport: "stdio", command: "", args: "", url: "", description: "", variables: [] });

export default function McpServers({
  syncAvailable,
  confirm,
  onError,
  onNotice,
}: {
  syncAvailable: boolean;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  onError: (error: string) => void;
  onNotice: (notice: string) => void;
}) {
  const [servers, setServers] = useState<Server[]>([]);
  const [keyword, setKeyword] = useState("");
  const [selectedServerId, setSelectedServerId] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [sources, setSources] = useState<Source[] | null>(null);
  const [dialogError, setDialogError] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [scanCount, setScanCount] = useState(0);
  const [testingServer, setTestingServer] = useState("");
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [importedTokens, setImportedTokens] = useState<string[]>([]);
  const [syncPlan, setSyncPlan] = useState<SyncPlan | null>(null);
  const [syncClients, setSyncClients] = useState<string[]>(["codex", "claude", "cursor"]);
  const [takeoverClients, setTakeoverClients] = useState<string[]>([]);
  const [syncHistory, setSyncHistory] = useState<SyncHistory | null>(null);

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
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const query = keyword.trim().toLocaleLowerCase();
  const visibleServers = servers.filter((server) => `${server.name} ${server.description ?? ""}`.toLocaleLowerCase().includes(query));
  const selectedServer = visibleServers.find((server) => server.id === selectedServerId) ?? visibleServers[0];
  const scanned = (sources ?? []).flatMap((source) => (source.candidates ?? []).map((candidate) => ({ source, candidate })));
  const importable = scanned.filter(({ candidate }) => !candidate.unsupported?.length);
  const unsupported = scanned.filter(({ candidate }) => candidate.unsupported?.length);
  const existingNames = new Set(servers.map((server) => server.name));

  function edit(server: Server) {
    const names = server.transport === "stdio" ? server.envNames : server.headerNames;
    setDraft({
      id: server.id, name: server.name, transport: server.transport,
      command: server.command ?? "", args: (server.args ?? []).join("\n"),
      url: server.url ?? "", description: server.description ?? "",
      variables: (names ?? []).map((name) => ({ name, saved: true })),
    });
    setDialogError("");
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft || busy) return;
    setBusy(true);
    setDialogError("");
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
      onNotice(t("servers.saved"));
    } catch (err) {
      setDialogError(message(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(server: Server) {
    if (busy) return;
    const ok = await confirm({
      title: t("servers.deleteTitle", { name: server.name }),
      message: t("servers.deleteMessage"),
      confirmLabel: t("detail.delete"),
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    onError("");
    try {
      await deleteMcpServer({ serverId: server.id });
      setTestResult(null);
      await load();
      onNotice(t("servers.deleted", { name: server.name }));
    } catch (err) {
      onError(t("servers.deleteError", { error: message(err) }));
    } finally {
      setBusy(false);
    }
  }

  async function test(server: Server) {
    if (busy) return;
    const target = server.transport === "stdio" ? JSON.stringify([server.command, ...(server.args ?? [])], null, 2) : server.url;
    const ok = await confirm({
      title: server.transport === "stdio" ? t("servers.testLocal") : t("servers.testRemote"),
      message: t("servers.trust", { target: target || "" }),
      confirmLabel: t("servers.testConfirm"),
    });
    if (!ok) return;
    setSelectedServerId(server.id);
    setSyncPlan(null);
    setSyncHistory(null);
    setBusy(true);
    setTestingServer(server.id);
    onError("");
    setTestResult(null);
    try {
      const result = await testMcpServer<{ status: string; tools?: TestResult["tools"] }>({ serverId: server.id });
      setTestResult({ id: server.id, testedAt: new Date(), ...result });
    } catch (err) {
      onError(message(err));
    } finally {
      setBusy(false);
      setTestingServer("");
    }
  }

  async function scan() {
    if (busy || scanning) return;
    setScanning(true);
    setScanCount((count) => count + 1);
    onError("");
    setDialogError("");
    try {
      const result = await scanMcpClients<{ sources?: Source[] }>({});
      setSources(result.sources ?? []);
      setImportedTokens([]);
    } catch (err) {
      if (sources) setDialogError(message(err));
      else onError(message(err));
    } finally {
      setScanning(false);
    }
  }

  async function importCandidate(candidate: Candidate) {
    if (!candidate.token || busy) return;
    const ok = await confirm({
      title: t("servers.importTitle", { name: candidate.name }),
      message: t("servers.importMessage"),
      confirmLabel: t("stats.ranking.import"),
    });
    if (!ok) return;
    setBusy(true);
    setDialogError("");
    try {
      await importMcpCandidate({ token: candidate.token });
      await load();
      setImportedTokens((tokens) => [...tokens, candidate.token!]);
    } catch (err) {
      setDialogError(t("servers.importError", { error: message(err) }));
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
    onError("");
    onNotice("");
    try {
      const result = await previewMcpSync<{ token?: string; targets?: SyncTarget[] }>({ serverId: server.id, clients: syncClients, takeoverClients: takeover, remove });
      setTakeoverClients(takeover);
      setSyncPlan({ server, remove, token: result.token, targets: result.targets ?? [] });
    } catch (err) {
      onError(message(err));
    } finally {
      setBusy(false);
    }
  }

  async function applySync() {
    if (!syncPlan?.token || busy) return;
    const ok = await confirm({
      title: syncPlan.remove ? t("servers.removeConfigTitle") : t("servers.syncTitle"),
      message: t("servers.syncMessage"),
      confirmLabel: syncPlan.remove ? t("ui.confirm.removal") : t("ui.confirm.sync"),
      danger: syncPlan.remove,
    });
    if (!ok) return;
    setBusy(true);
    onError("");
    try {
      const result = await applyMcpSync<{ results?: { client: string; status: string; operationId?: string }[] }>({ serverId: syncPlan.server.id, token: syncPlan.token });
      setSyncPlan({ ...syncPlan, token: undefined, results: result.results ?? [] });
    } catch (err) {
      onError(t("servers.previewRetry", { error: message(err) }));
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
    onError("");
    onNotice("");
    try {
      const result = await listMcpSyncHistory<{ operations?: SyncHistory["operations"]; nextBeforeOperationId?: string }>({ serverId: server.id, beforeOperationId });
      setSyncHistory((history) => ({
        server,
        operations: [...(beforeOperationId && history?.server.id === server.id ? history.operations : []), ...(result.operations ?? [])],
        nextBeforeOperationId: result.nextBeforeOperationId,
      }));
    } catch (err) {
      onError(message(err));
    } finally {
      setBusy(false);
    }
  }

  async function restoreSync(server: Server, client: string, operationId: string) {
    if (busy) return;
    const ok = await confirm({
      title: t("servers.restoreTitle", { client }),
      message: t("servers.restoreMessage"),
      confirmLabel: t("ui.check.and.restore"),
    });
    if (!ok) return;
    setBusy(true);
    onError("");
    onNotice("");
    try {
      await restoreMcpSync({ serverId: server.id, client, operationId });
      onNotice(t("servers.restored", { client }));
      setSyncPlan((plan) => plan?.server.id === server.id ? { ...plan, token: undefined, results: plan.results?.map((item) => item.operationId === operationId ? { ...item, status: "restored", operationId: undefined } : item) } : plan);
      if (syncHistory?.server.id === server.id) {
        const result = await listMcpSyncHistory<{ operations?: SyncHistory["operations"]; nextBeforeOperationId?: string }>({ serverId: server.id });
        setSyncHistory({ server, operations: result.operations ?? [], nextBeforeOperationId: result.nextBeforeOperationId });
      }
    } catch (err) {
      onError(t("servers.changedError", { error: message(err) }));
    } finally {
      setBusy(false);
    }
  }

  async function keepConflict(server: Server, client: string, operationId: string) {
    if (busy) return;
    const ok = await confirm({
      title: t("servers.keepTitle", { client }),
      message: t("servers.keepMessage"),
      confirmLabel: t("ui.keep.current.file"),
    });
    if (!ok) return;
    setBusy(true);
    onError("");
    onNotice("");
    try {
      await keepMcpSyncConflict({ serverId: server.id, client, operationId });
      setSyncHistory((history) => history?.server.id === server.id ? { ...history, operations: history.operations.map((item) => item.operationId === operationId ? { ...item, status: "aborted" } : item) } : history);
      setSyncPlan(null);
      onNotice(t("servers.kept", { client }));
    } catch (err) {
      onError(message(err));
    } finally {
      setBusy(false);
    }
  }

  async function deleteBackup(server: Server, client: string, operationId: string) {
    if (busy) return;
    const ok = await confirm({
      title: t("servers.deleteBackupTitle", { client }),
      message: t("servers.deleteBackupMessage"),
      confirmLabel: t("servers.permanentDelete"),
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    onError("");
    onNotice("");
    try {
      await deleteMcpSyncBackup({ serverId: server.id, client, operationId });
      setSyncHistory((history) => history?.server.id === server.id ? { ...history, operations: history.operations.map((item) => item.operationId === operationId ? { ...item, backupAvailable: false, restoreAvailable: false } : item) } : history);
      onNotice(t("servers.deletedBackup", { client }));
    } catch (err) {
      onError(message(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="detail-layout has-sidebar">
        <section className="detail-main section-panel" aria-label={t("mcp.serverList")}>
          <div className="mcp-search-row">
            <SearchInput label={t("ui.search.servers")} placeholder={t("ui.search.names.or.descriptions")} value={keyword} onChange={setKeyword} shortcut />
            <span role="status" className="result-count">
              {loading ? <Loading>{t("ui.loading")}</Loading> : loadError ? t("ui.failed.to.load") : t(query ? "mcp.matches" : "mcp.serverCount", { count: visibleServers.length })}
            </span>
            {keyword && <button type="button" className="text-button" onClick={() => setKeyword("")}>{t("stats.ranking.clearSearch")}</button>}
            <div className="action-row">
              <button type="button" className="secondary" disabled={busy} onClick={() => void scan()}>{t("ui.import.from.clients")}</button>
              <button type="button" disabled={busy} onClick={() => { setDraft(emptyDraft()); setDialogError(""); }}>{t("ui.add.server")}</button>
            </div>
          </div>
          <div className="version-table">
            {loading ? (
              <p role="status"><Loading>{t("ui.loading.servers")}</Loading></p>
            ) : loadError ? (
              <div className="mcp-load-error" role="alert">
                <span>{t("mcp.loadError", { error: loadError })}</span>
                <button type="button" className="secondary" onClick={() => void load()}>{t("common.retry")}</button>
              </div>
            ) : servers.length === 0 ? (
              <p className="hint">{t("mcp.empty", { count: supportedSyncClients.length, clients: supportedSyncClients.map((client) => clientLabels[client] ?? client).join(", ") })}</p>
            ) : visibleServers.length === 0 ? (
              <p className="hint">{t("ui.no.matching.servers.try.another.search")}</p>
            ) : (
              <>
                <div className="mcp-server-columns" aria-hidden="true"><span>{t("ui.server")}</span><span>{t("library.table.colActions")}</span></div>
                <ul className="mcp-server-list">
                  {visibleServers.map((server) => (
                    <li key={server.id}>
                      <div className={`mcp-server-row${selectedServer?.id === server.id ? " is-selected" : ""}`}>
                        <div className="mcp-server-info">
                          <div className="mcp-server-name">
                            <button type="button" className="mcp-server-select" aria-pressed={selectedServer?.id === server.id} onClick={() => setSelectedServerId(server.id)}>
                              {server.name}
                            </button>
                            <span className="badge">{server.transport === "stdio" ? t("ui.local.command") : t("ui.remote.http")}</span>
                          </div>
                          {server.description && <p>{server.description}</p>}
                        </div>
                        <div className="mcp-row-actions">
                          <button type="button" className="text-button" disabled={busy} onClick={() => void test(server)}>
                            {testingServer === server.id ? <Loading>{t("settings.proxy.testing")}</Loading> : t("settings.proxy.testConnection")}
                          </button>
                          <button type="button" className="text-button" disabled={busy} onClick={() => edit(server)}>{t("detail.edit")}</button>
                          <Menu label={t("catalog.more", { name: server.name })}>
                            <button type="button" disabled={busy || !syncAvailable} onClick={() => void previewSync(server)}>{t("ui.preview.sync")}</button>
                            <button type="button" disabled={busy || !syncAvailable} onClick={() => void previewSync(server, [], true)}>{t("ui.remove.client.configuration")}</button>
                            <button type="button" disabled={busy || !syncAvailable} onClick={() => void showHistory(server)}>{t("ui.sync.history")}</button>
                            <button type="button" className="danger-text" disabled={busy} onClick={() => void remove(server)}>{t("library.actions.delete")}</button>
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

        <aside className="page-detail-sidebar" aria-label={t("ui.server.preview")}>
          <h2>{t("ui.server.preview")}</h2>
          {loading || loadError ? (
            <p className="hint">{loading ? <Loading>{t("ui.loading.servers")}</Loading> : t("ui.could.not.load.servers.try.again")}</p>
          ) : selectedServer ? (
            <>
              <dl className="detail-facts">
                <dt>{t("workspace.dialog.nameLabel")}</dt><dd>{selectedServer.name}</dd>
                <dt>{t("review.type")}</dt><dd>{selectedServer.transport === "stdio" ? t("ui.local.command") : t("ui.remote.http")}</dd>
                {selectedServer.description && <><dt>{t("ui.description")}</dt><dd>{selectedServer.description}</dd></>}
                <dt>{selectedServer.transport === "stdio" ? t("ui.command") : t("mcpc.info.url")}</dt>
                <dd><code>{selectedServer.transport === "stdio" ? [selectedServer.command, ...(selectedServer.args ?? [])].filter(Boolean).join(" ") : selectedServer.url}</code></dd>
              </dl>

              {syncPlan?.server.id === selectedServer?.id && (
                <section className="mcp-panel-result" aria-label={t("ui.sync.preview")}>
                  <h2>{syncPlan.remove ? t("ui.remove.client.configuration") : t("ui.sync")} {syncPlan.server.name}</h2>
                  <p className="hint">{t("servers.previewHelp")}</p>
                  {syncPlan.targets[0]?.backupDirectory && <p className="hint">{t("servers.backupDir")}<code>{syncPlan.targets[0].backupDirectory}</code></p>}
                  <div className="field-group" role="group" aria-label={t("ui.select.clients")}>
                    <span className="field-label">{t("ui.select.clients")}</span>
                    <div className="action-row">
                      {supportedSyncClients.map((client) => (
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
                          <span>{clientLabels[client] ?? client}</span>
                        </label>
                      ))}
                      <button type="button" className="secondary" disabled={busy || !syncClients.length} onClick={() => void previewSync(syncPlan.server, [], syncPlan.remove)}>{t("ui.preview.again")}</button>
                    </div>
                  </div>
                  <ul>
                    {syncPlan.targets.map((target) => (
                      <li key={target.client}>
                        <strong>{clientLabels[target.client] ?? target.client}</strong> · {localizedLabel(syncLabels, target.status)} <small>{target.path}</small>
                        {!!target.changedFields?.length && <span>{t("servers.changedFields", { fields: target.changedFields.map((field) => localizedLabel(syncFields, field)).join(", ") })}</span>}
                        {!syncPlan.remove && (target.status === "unmanaged" || target.status === "modified") && !syncPlan.results && (
                          <button
                            type="button"
                            className="secondary"
                            disabled={busy}
                            onClick={() => void (async () => {
                              const ok = await confirm({
                                title: t("servers.takeoverTitle", { client: target.client }),
                                message: t("servers.takeoverMessage"),
                                confirmLabel: t("ui.take.over.and.preview"),
                              });
                              if (ok) void previewSync(syncPlan.server, [...takeoverClients, target.client]);
                            })()}
                          >
                            {t("ui.take.over.and.preview")}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                  {syncPlan.results && (
                    <ul aria-live="polite">
                      {syncPlan.results.map((result) => (
                        <li key={result.client}>
                          {clientLabels[result.client] ?? result.client}: {result.status === "restored" ? t("servers.preSyncRestored") : localizedLabel(syncLabels, result.status)}
                          {result.status === "complete" && result.operationId && (
                            <> <button type="button" className="secondary" disabled={busy} onClick={() => void restoreSync(syncPlan.server, result.client, result.operationId!)}>{t("ui.restore.configuration.before.sync")}</button></>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="dialog-actions">
                    <button type="button" className="secondary" disabled={busy} onClick={() => setSyncPlan(null)}>{t("common.close")}</button>
                    {syncPlan.token && (
                      <button type="button" className={syncPlan.remove ? "danger" : undefined} disabled={busy} onClick={() => void applySync()}>
                        {syncPlan.remove ? t("ui.confirm.removal") : t("ui.confirm.sync")}
                      </button>
                    )}
                  </div>
                </section>
              )}

              {syncHistory?.server.id === selectedServer?.id && (
                <section className="mcp-panel-result" aria-label={t("ui.sync.history")}>
                  <h2>{t("servers.history", { name: syncHistory.server.name })}</h2>
                  <p className="hint">{t("servers.historyHelp")}</p>
                  {syncHistory.operations.length === 0 ? <p className="hint">{t("ui.no.sync.history")}</p> : (
                    <ul>
                      {syncHistory.operations.map((item) => (
                        <li key={item.operationId}>
                          <strong>{item.client}</strong> · {item.createTime} · {item.status === "complete" ? t("servers.completed") : item.status === "conflict" ? t("servers.conflict") : item.status === "aborted" ? t("servers.aborted") : t("servers.recoveryCheck")} <small>{item.path}</small>
                          <div className="action-row">
                            {item.restoreAvailable && <button type="button" className="secondary" disabled={busy} onClick={() => void restoreSync(syncHistory.server, item.client, item.operationId)}>{t("ui.check.and.restore")}</button>}
                            {item.backupAvailable && <button type="button" className="secondary danger-text" disabled={busy} onClick={() => void deleteBackup(syncHistory.server, item.client, item.operationId)}>{t("ui.delete.backup")}</button>}
                            {item.status === "conflict" && <button type="button" className="secondary" disabled={busy} onClick={() => void keepConflict(syncHistory.server, item.client, item.operationId)}>{t("ui.keep.current.file")}</button>}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="dialog-actions">
                    {syncHistory.nextBeforeOperationId && <button type="button" className="secondary" disabled={busy} onClick={() => void showHistory(syncHistory.server, syncHistory.nextBeforeOperationId)}>{t("discover.actions.loadMore")}</button>}
                    <button type="button" className="secondary" onClick={() => setSyncHistory(null)}>{t("common.close")}</button>
                  </div>
                </section>
              )}

              {testResult?.id === selectedServer?.id && (
                <section className="mcp-panel-result" aria-live="polite" aria-label={t("ui.connection.test.result")}>
                  <div className="mcp-result-heading">
                    <span className={`mcp-result-status${testResult.status === "ok" ? " is-success" : " is-error"}`}>
                      {testResult.status === "ok" ? t("ui.test.succeeded") : t("ui.test.failed")}
                    </span>
                    <button type="button" className="text-button" onClick={() => setTestResult(null)}>{t("ui.clear")}</button>
                  </div>
                  <time className="mcp-result-time" dateTime={testResult.testedAt.toISOString()}>
                    {testResult.testedAt.toLocaleString(getLocale(), { year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })}
                  </time>
                  {testResult.status === "ok" ? (
                    <>
                      <p className="mcp-result-hint mcp-result-warning">
                        <Info size={13} strokeWidth={1.7} aria-hidden="true" />
                        <span>{t("ui.this.does.not.mean.the.client")}</span>
                      </p>
                      <details className="mcp-tools">
                        <summary>{t("servers.tools", { count: testResult.tools?.length ?? 0 })}</summary>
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
                      {testResult.status === "timeout" ? t("servers.timeout")
                        : testResult.status === "command_not_found" ? t("servers.commandNotFound")
                        : testResult.status === "authentication_failed" ? t("servers.authFailed")
                        : t("servers.connectError")}
                    </p>
                  )}
                </section>
              )}
            </>
          ) : <p className="hint">{t("ui.select.a.server.to.view.details")}</p>}
        </aside>
      </div>

      {sources && (
        <Dialog title={t("ui.import.from.clients")} workflow disableClose={busy || scanning} onClose={() => { setSources(null); setDialogError(""); }}>
          <div className="form-stack">
            <p className="hint">{t("servers.importHelp", { count: supportedSyncClients.length, clients: supportedSyncClients.map((client) => clientLabels[client] ?? client).join(", ") })}</p>
            <Failure error={dialogError} />
            {importable.length === 0 ? (
              <p className="mcp-import-empty">{t("ui.no.servers.available.for.direct.import")}</p>
            ) : (
              <ul className="mcp-import-list">
                {importable.map(({ source, candidate }) => {
                  const imported = !!candidate.token && importedTokens.includes(candidate.token);
                  const exists = !imported && existingNames.has(candidate.name);
                  return (
                    <li key={`${source.client}:${candidate.name}`}>
                      <div>
                        <strong>{candidate.name}</strong>
                        <p>{source.client} · {candidate.transport === "stdio" ? t("ui.local.command") : t("ui.remote.http")}</p>
                      </div>
                      <button
                        type="button"
                        className="secondary"
                        disabled={busy || scanning || !candidate.token || imported || exists}
                        onClick={() => void importCandidate(candidate)}
                      >
                        {imported ? t("ui.imported") : exists ? t("ui.already.exists") : t("stats.ranking.import")}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {unsupported.length > 0 && (
              <details className="mcp-import-details">
                <summary>{t("servers.unsupported", { count: unsupported.length })}</summary>
                <p>{t("ui.these.configurations.contain.options.skillhub.does")}</p>
                <ul>
                  {unsupported.map(({ source, candidate }) => (
                    <li key={`${source.client}:${candidate.name}`}>
                      <strong>{candidate.name}</strong>
                      <span>{source.client} · {candidate.unsupported?.map((field) => localizedLabel(unsupportedLabels, field)).join(t("common.listSeparator"))}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <details className="mcp-import-details">
              <summary>{t("ui.view.scanned.sources")}</summary>
              <ul>
                {sources.map((source) => (
                  <li key={source.client}>
                    <strong>{source.client}</strong>
                    <span>
                      {source.status === "ok" ? (source.candidates?.length ? t("servers.found", { count: source.candidates.length }) : t("ui.no.servers"))
                        : source.status === "missing" ? t("ui.configuration.file.not.found")
                        : source.status === "invalid" ? t("ui.invalid.configuration.format") : t("ui.unable.to.read.configuration")}
                    </span>
                    <code>{source.path}</code>
                  </li>
                ))}
              </ul>
            </details>
            <div className="dialog-actions">
              <button
                type="button"
                className="secondary icon-button mcp-refresh"
                disabled={busy || scanning}
                aria-label={t("workspace.rescan")}
                title={t("workspace.rescan")}
                aria-busy={scanning}
                onClick={() => void scan()}
              >
                <RefreshCw
                  key={scanCount}
                  className={`${scanCount ? "is-rotating" : ""}${scanning ? " is-loading" : ""}`}
                  size={14}
                  strokeWidth={1.7}
                  aria-hidden="true"
                />
              </button>
              <button type="button" className="secondary" disabled={busy || scanning} onClick={() => { setSources(null); setDialogError(""); }}>{t("common.close")}</button>
            </div>
          </div>
        </Dialog>
      )}

      {draft && (
        <Dialog title={draft.id ? t("ui.edit.server") : t("ui.add.server")} className="mcp-dialog" disableClose={busy} onClose={() => { setDraft(null); setDialogError(""); }}>
          <form className="form-stack" onSubmit={(event) => void save(event)}>
            <Failure error={dialogError} />
            <div className="mcp-form-identity">
              <label>
                {t("workspace.dialog.nameLabel")}
                <input required maxLength={128} readOnly={!!draft.id} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
                {draft.id && <span className="hint">{t("ui.cannot.be.changed.after.creation")}</span>}
              </label>
              <label>
                {t("review.type")}
                <select value={draft.transport} onChange={(e) => setDraft({ ...draft, transport: e.target.value, variables: [] })}>
                  <option value="stdio">{t("ui.local.command.stdio")}</option>
                  <option value="http">{t("ui.remote.http")}</option>
                </select>
              </label>
            </div>
            {draft.transport === "stdio" ? (
              <>
                <label>{t("ui.command")}<input required value={draft.command} onChange={(e) => setDraft({ ...draft, command: e.target.value })} /></label>
                <label>{t("ui.arguments.one.per.line")}<textarea rows={3} value={draft.args} onChange={(e) => setDraft({ ...draft, args: e.target.value })} /></label>
              </>
            ) : (
              <label>{t("ui.server.url")}<input type="url" required value={draft.url} onChange={(e) => setDraft({ ...draft, url: e.target.value })} /></label>
            )}
            <label>{t("ui.description.optional")}<input value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} /></label>
            <fieldset className="mcp-variables">
              <legend>{draft.transport === "stdio" ? t("ui.environment.variables") : t("ui.headers")}</legend>
              {draft.variables.map((variable, index) => (
                <div className="mcp-variable" key={index}>
                  <input aria-label={t("workspace.dialog.nameLabel")} placeholder={t("workspace.dialog.nameLabel")} required value={variable.name} readOnly={variable.saved} onChange={(e) => setDraft({ ...draft, variables: draft.variables.map((v, i) => i === index ? { ...v, name: e.target.value } : v) })} />
                  <input aria-label={t("servers.variableValue", { name: variable.name || t("servers.variable") })} type="password" placeholder={variable.saved ? t("ui.saved.leave.blank.to.keep") : t("ui.value")} value={variable.value ?? ""} onChange={(e) => setDraft({ ...draft, variables: draft.variables.map((v, i) => i === index ? { ...v, value: v.saved && !e.target.value ? undefined : e.target.value } : v) })} />
                  <button type="button" className="secondary" onClick={() => setDraft({ ...draft, variables: draft.variables.filter((_, i) => i !== index) })}>{t("ui.remove")}</button>
                </div>
              ))}
              <button type="button" className="secondary" onClick={() => setDraft({ ...draft, variables: [...draft.variables, { name: "", value: "" }] })}>
                {draft.transport === "stdio" ? t("ui.add.environment.variable") : t("ui.add.header")}
              </button>
              <p className="hint">{t("ui.values.may.be.stored.in.plaintext")}</p>
            </fieldset>
            <div className="dialog-actions">
              <button type="button" className="secondary" disabled={busy} onClick={() => { setDraft(null); setDialogError(""); }}>{t("common.cancel")}</button>
              <button type="submit" disabled={busy}>{busy ? <Loading>{t("ui.saving")}</Loading> : t("mcpc.service.save")}</button>
            </div>
          </form>
        </Dialog>
      )}
    </>
  );
}
