import { useEffect, useState } from "react";
import { clearSkillUsage, getSkillUsageSettings, scanSkillUsage, setSkillUsageExclusion, setSkillUsageSettings } from "@/generated/api-client";
import { Loading } from "./loading";
import { useConfirm, useSkillOperation } from "./skill-ui";
import { userPresets } from "./workspace-presets";

const presetById = new Map<string, (typeof userPresets)[number]>(userPresets.map((preset) => [preset.id, preset]));
const presetOrder = new Map<string, number>(userPresets.map((preset, index) => [preset.id, index]));

export type UsageClientOption = {
  id: string;
  label: string;
  supported: boolean;
};

export type UsageSettingsData = {
  enabled: boolean;
  clients: string[];
  lookbackDays: number;
  lastScannedAt: number;
  lastScanError: string;
  totalEvents: number;
  trackedFiles: number;
  availableClients: UsageClientOption[];
  exclusions: { workspacePath: string; workspaceScope: string }[];
};

function formatUnixTime(unix: number) {
  if (!unix) return "尚未扫描";
  return new Date(unix * 1000).toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function normalizeSettings(raw: Partial<UsageSettingsData>): UsageSettingsData {
  const available = Array.isArray(raw.availableClients) ? raw.availableClients : [];
  return {
    enabled: Boolean(raw.enabled),
    clients: Array.isArray(raw.clients) ? raw.clients : [],
    lookbackDays: Number(raw.lookbackDays) || 30,
    lastScannedAt: Number(raw.lastScannedAt) || 0,
    lastScanError: raw.lastScanError ?? "",
    totalEvents: Number(raw.totalEvents) || 0,
    trackedFiles: Number(raw.trackedFiles) || 0,
    availableClients: available,
    exclusions: Array.isArray(raw.exclusions) ? raw.exclusions : [],
  };
}

export function UsageClients({ settings, busy, onChange }: {
  settings: UsageSettingsData;
  busy: boolean;
  onChange: (clients: string[]) => void;
}) {
  const supportedClients = settings.availableClients.filter((item) => item.supported).map((item) => item.id);
  const allClientsSelected = supportedClients.length > 0 && supportedClients.every((id) => settings.clients.includes(id));
  const platforms = [...settings.availableClients].sort((a, b) =>
    (presetOrder.get(a.id) ?? userPresets.length) - (presetOrder.get(b.id) ?? userPresets.length),
  );

  return (
    <div className="settings-section">
      <div className="usage-platform-heading">
        <span className="settings-section-title">统计哪些助手</span>
        <button type="button" className="text-button" disabled={busy || supportedClients.length === 0} onClick={() => onChange(allClientsSelected ? [] : supportedClients)}>{allClientsSelected ? "取消全选" : "全选"}</button>
      </div>
      <div className="usage-client-list">
        {platforms.map((item) => {
          const checked = settings.clients.includes(item.id);
          const preset = presetById.get(item.id);
          return (
            <label key={item.id} className="checkbox-row usage-client-option">
              <input
                type="checkbox"
                checked={checked}
                disabled={busy || !item.supported}
                onChange={(event) => {
                  const nextClients = event.target.checked
                    ? [...settings.clients, item.id]
                    : settings.clients.filter((c) => c !== item.id);
                  onChange(nextClients);
                }}
              />
              {preset && <img className={"monochrome" in preset ? "workspace-brand-monochrome" : undefined} src={preset.icon} alt="" />}
              <span>{item.label}</span>
              {(item.id === "copilot" || item.id === "codebuddy") && item.supported && <span className="usage-client-status">CLI</span>}
              {!item.supported && <span className="usage-client-status">暂不支持</span>}
            </label>
          );
        })}
      </div>
      {settings.availableClients.some((item) => !item.supported) && (
        <p className="usage-settings-hint">标为暂不支持的助手不会读取会话记录。</p>
      )}
    </div>
  );
}

export function UsageSettings({
  onBusyChange,
  onFeedback,
  showExclusions,
  onShowExclusions,
}: {
  onBusyChange?: (busy: boolean) => void;
  onFeedback?: (feedback: { error?: string; notice?: string }) => void;
  showExclusions: boolean;
  onShowExclusions: () => void;
}) {
  const [settings, setSettings] = useState<UsageSettingsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const operation = useSkillOperation(0);
  const { confirm, dialog: confirmDialog } = useConfirm();

  const scanning = operation.busy === "扫描会话日志";
  const busy = loading || Boolean(operation.busy);
  const canScan = !busy && Boolean(settings?.enabled && settings.clients.length);
  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

  useEffect(() => {
    if (!onFeedback) return;
    if (operation.error || operation.notice) {
      onFeedback({ error: operation.error, notice: operation.notice });
      operation.dismiss();
    }
  }, [onFeedback, operation.dismiss, operation.error, operation.notice]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError("");
    void getSkillUsageSettings<Partial<UsageSettingsData>>({}, { signal: controller.signal })
      .then((res) => {
        if (!controller.signal.aborted) {
          setSettings(normalizeSettings(res));
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setLoadError(err instanceof Error ? err.message : "无法读取统计配置");
          setLoading(false);
        }
      });
    return () => controller.abort();
  }, [loadAttempt]);

  async function save(next: UsageSettingsData, notice?: string) {
    setLoadError("");
    await operation.run("保存统计配置", async () => {
      const res = await setSkillUsageSettings<Partial<UsageSettingsData>>({
        enabled: next.enabled,
        clients: next.clients,
        lookbackDays: next.lookbackDays,
      });
      setSettings(normalizeSettings(res));
      window.dispatchEvent(new Event("skillhub-usage-changed"));
      if (notice) operation.setNotice(notice);
    });
  }

  async function restoreExclusion(workspacePath: string, workspaceScope: string) {
    await operation.run("恢复工作目录", async () => {
      const res = await setSkillUsageExclusion<Partial<UsageSettingsData>>({ workspacePath, workspaceScope, excluded: false });
      setSettings(normalizeSettings(res));
      window.dispatchEvent(new Event("skillhub-usage-changed"));
      operation.setNotice("已恢复统计。可在「扫描详情与历史记录」中补读历史记录。");
    });
  }

  async function runScan(force: boolean) {
    if (force) {
      const confirmed = await confirm({
        title: "重建历史统计",
        message: `将用近 ${settings?.lookbackDays ?? 30} 天内可读取的日志替换已选助手的统计。超出回溯范围或原日志已丢失的记录无法重建。`,
        confirmLabel: "重建历史统计",
        danger: true,
      });
      if (!confirmed) return;
    }
    setLoadError("");
    await operation.run("扫描会话日志", async () => {
      try {
        const res = await scanSkillUsage<{ settings?: Partial<UsageSettingsData>; newEvents?: number }>({ force });
        if (res.settings) {
          setSettings(normalizeSettings(res.settings));
        }
        const count = res.newEvents ?? 0;
        if (force) {
          operation.setNotice(`已重建历史统计，共 ${count} 条记录。`);
        } else if (count === 0) {
          operation.setNotice("扫描完成，暂无新增记录。");
        } else {
          operation.setNotice(`扫描完成，新增 ${count} 条记录。`);
        }
      } finally {
        window.dispatchEvent(new Event("skillhub-usage-changed"));
      }
    });
  }

  async function handleClear() {
    const confirmed = await confirm({
      title: "清空调用统计记录",
      message: "将删除所有已采集的 Skill 调用事件与文件扫描游标，采集开关和配置会保留。此操作不可恢复。",
      confirmLabel: "确认清空",
      danger: true,
    });
    if (!confirmed) return;

    await operation.run("清空统计记录", async () => {
      const res = await clearSkillUsage<Partial<UsageSettingsData>>({});
      setSettings(normalizeSettings(res));
      window.dispatchEvent(new Event("skillhub-usage-changed"));
      operation.setNotice("已清空全部调用统计记录。");
    });
  }

  if (loading) {
    return (
      <div className="settings-section">
        <p role="status"><Loading>正在加载调用统计配置…</Loading></p>
      </div>
    );
  }

  if (!settings) {
    return (
      <div className="settings-section">
        <p className="inline-alert" role="alert">{loadError}</p>
        <button type="button" className="secondary" onClick={() => { setLoading(true); setLoadAttempt((value) => value + 1); }}>重试</button>
      </div>
    );
  }

  if (showExclusions) {
    return (
      <div className="usage-exclusions">
        <p className="usage-settings-hint">恢复后将统计新记录。如需补回旧记录，请返回统计设置重建历史统计。</p>
        {settings.exclusions.length > 0 ? (
          <div className="usage-exclusion-list" role="region" aria-label="已排除的目录" tabIndex={0}>
            {settings.exclusions.map((item) => (
              <div className="usage-exclusion-item" key={`${item.workspaceScope}:${item.workspacePath}`}>
                <code>{item.workspacePath}</code>
                <button type="button" className="text-button" disabled={busy} onClick={() => void restoreExclusion(item.workspacePath, item.workspaceScope)}>恢复</button>
              </div>
            ))}
          </div>
        ) : <p className="usage-settings-hint">暂无排除的目录。</p>}
      </div>
    );
  }

  return (
    <div className="form-stack usage-settings-panel">
      <div className="settings-section">
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={settings.enabled}
            disabled={busy}
            onChange={(event) => void save({ ...settings, enabled: event.target.checked }, event.target.checked ? "已开启本地会话日志统计。" : "已暂停本地会话日志统计。")}
          />
          <span>统计技能使用情况</span>
        </label>
        <p className="usage-settings-hint">仅读取所选助手在本机保存的使用记录。关闭后停止更新，已有统计仍保留。</p>
      </div>

      <UsageClients settings={settings} busy={busy} onChange={(clients) => void save({ ...settings, clients }, "已更新统计范围。")} />

      <div className="settings-section">
        <label className="field-group">
          <span>读取最近的记录</span>
          <select
            value={settings.lookbackDays}
            disabled={busy}
            onChange={(event) => void save({ ...settings, lookbackDays: Number(event.target.value) }, "已更新回溯天数。")}
          >
            <option value={7}>最近 7 天</option>
            <option value={30}>最近 30 天</option>
            <option value={90}>最近 90 天</option>
          </select>
        </label>
      </div>

      <div className="settings-section">
        <div className="usage-platform-heading">
          <span className="settings-section-title">已排除的目录 <span className="usage-exclusion-count">{settings.exclusions.length} 个</span></span>
          <button type="button" className="text-button" disabled={busy || settings.exclusions.length === 0} onClick={() => { operation.dismiss(); onFeedback?.({}); onShowExclusions(); }}>查看详情</button>
        </div>
      </div>

      <details className="settings-section usage-status-card">
        <summary>扫描详情与历史记录</summary>
        <dl className="usage-status-meta">
          <div>
            <dt>最近扫描</dt>
            <dd>{formatUnixTime(settings.lastScannedAt)}</dd>
          </div>
          <div>
            <dt>累计事件</dt>
            <dd>{settings.totalEvents} 条</dd>
          </div>
          <div>
            <dt>已跟踪日志</dt>
            <dd>{settings.trackedFiles} 个文件</dd>
          </div>
        </dl>
        {settings.lastScanError && (
          <p className="inline-alert" role="alert">上次扫描异常：{settings.lastScanError}</p>
        )}
        <div className="action-row usage-scan-actions">
          <button type="button" disabled={!canScan} onClick={() => void runScan(false)}>
            {scanning ? "正在扫描…" : "更新使用记录"}
          </button>
          <button type="button" className="secondary" disabled={!canScan} onClick={() => void runScan(true)}>
            重建历史统计
          </button>
          <button type="button" className="secondary danger-text" disabled={busy || (settings.totalEvents === 0 && settings.trackedFiles === 0)} onClick={() => void handleClear()}>
            清空统计
          </button>
        </div>
        <p className="hint">重建将按回溯天数替换已选助手的统计。</p>
      </details>

      {confirmDialog}
    </div>
  );
}
