import { useEffect, useState } from "react";
import { clearSkillUsage, getSkillUsageSettings, scanSkillUsage, setSkillUsageSettings } from "@/generated/api-client";
import { Loading } from "./loading";
import { OperationFeedback, useConfirm, useSkillOperation } from "./skill-ui";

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

function normalizeSettings(raw: Partial<UsageSettingsData>): UsageSettingsData {
  const available = Array.isArray(raw.availableClients) ? raw.availableClients : [];
  const supportedIds = available.filter((c) => c.supported).map((c) => c.id);
  return {
    enabled: Boolean(raw.enabled),
    clients: Array.isArray(raw.clients) && raw.clients.length > 0 ? raw.clients : supportedIds,
    lookbackDays: Number(raw.lookbackDays) || 30,
    lastScannedAt: Number(raw.lastScannedAt) || 0,
    lastScanError: raw.lastScanError ?? "",
    totalEvents: Number(raw.totalEvents) || 0,
    trackedFiles: Number(raw.trackedFiles) || 0,
    availableClients: available,
  };
}

export function UsageSettings({ onBusyChange }: { onBusyChange?: (busy: boolean) => void }) {
  const [settings, setSettings] = useState<UsageSettingsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [loadError, setLoadError] = useState("");
  const operation = useSkillOperation();
  const { confirm, dialog: confirmDialog } = useConfirm();

  const busy = loading || scanning || Boolean(operation.busy);

  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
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
  }, []);

  async function save(next: UsageSettingsData, notice?: string) {
    setLoadError("");
    await operation.run("保存统计配置", async () => {
      const res = await setSkillUsageSettings<Partial<UsageSettingsData>>({
        enabled: next.enabled,
        clients: next.clients,
        lookbackDays: next.lookbackDays,
      });
      setSettings(normalizeSettings(res));
      if (notice) operation.setNotice(notice);
    });
  }

  async function runScan(force: boolean) {
    setLoadError("");
    setScanning(true);
    try {
      await operation.run("扫描会话日志", async () => {
        const res = await scanSkillUsage<{ settings?: Partial<UsageSettingsData>; newEvents?: number; scannedFiles?: number }>({ force });
        if (res.settings) {
          setSettings(normalizeSettings(res.settings));
        }
        operation.setNotice(`扫描完成：检查 ${res.scannedFiles ?? 0} 个变更文件，新增 ${res.newEvents ?? 0} 条调用记录。`);
      });
    } finally {
      setScanning(false);
    }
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
      operation.setNotice("已清空全部调用统计记录。");
    });
  }

  if (loading || !settings) {
    return (
      <div className="settings-section">
        <p role="status"><Loading>正在加载调用统计配置…</Loading></p>
        {loadError && <p className="inline-alert" role="alert">{loadError}</p>}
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
          <span>开启本地会话日志增量统计</span>
        </label>
        <p className="field-hint">仅在本地读取 AI 客户端会话日志中的 SKILL.md 调用记录，不上传任何数据，也不消耗模型额度。</p>
      </div>

      <div className="settings-section">
        <span className="settings-section-title">采集平台</span>
        <div className="usage-client-list">
          {settings.availableClients.filter((item) => item.supported).map((item) => {
            const checked = settings.clients.includes(item.id);
            const selectedSupportedCount = settings.clients.filter((id) =>
              settings.availableClients.some((c) => c.id === id && c.supported),
            ).length;
            return (
              <label key={item.id} className="checkbox-row">
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={busy || (checked && selectedSupportedCount <= 1)}
                  onChange={(event) => {
                    const nextClients = event.target.checked
                      ? [...settings.clients, item.id]
                      : settings.clients.filter((c) => c !== item.id);
                    void save({ ...settings, clients: nextClients }, "已更新采集平台。");
                  }}
                />
                <span>{item.label}</span>
              </label>
            );
          })}
        </div>
        {settings.availableClients.some((item) => !item.supported) && (
          <p className="field-hint">
            其余默认平台（{settings.availableClients.filter((item) => !item.supported).map((item) => item.label).join("、")}）已纳入目录归属识别，日志解析器将在后续按平台逐步接入。
          </p>
        )}
      </div>

      <div className="settings-section">
        <label className="field-group">
          <span>扫描回溯范围</span>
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

      <div className="settings-section usage-status-card">
        <span className="settings-section-title">扫描状态与操作</span>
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
        <div className="action-row">
          <button type="button" disabled={busy} onClick={() => void runScan(false)}>
            {scanning ? "正在扫描…" : "立即增量扫描"}
          </button>
          <button type="button" className="secondary" disabled={busy} onClick={() => void runScan(true)}>
            全量重扫
          </button>
          <button type="button" className="danger-text" disabled={busy || (settings.totalEvents === 0 && settings.trackedFiles === 0)} onClick={() => void handleClear()}>
            清空统计
          </button>
        </div>
      </div>

      <OperationFeedback {...operation} />
      {confirmDialog}
    </div>
  );
}
