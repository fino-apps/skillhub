import { useEffect, useState } from "react";
import { clearSkillUsage, getSkillUsageSettings, scanSkillUsage, setSkillUsageExclusion, setSkillUsageSettings } from "@/generated/api-client";
import type { Locale } from "@/i18n";
import { useI18n } from "@/i18n/context";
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

function formatUnixTime(locale: Locale, unix: number, emptyLabel: string) {
  if (!unix) return emptyLabel;
  return new Date(unix * 1000).toLocaleString(locale, {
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
  const { t } = useI18n();
  const supportedClients = settings.availableClients.filter((item) => item.supported).map((item) => item.id);
  const allClientsSelected = supportedClients.length > 0 && supportedClients.every((id) => settings.clients.includes(id));
  const platforms = [...settings.availableClients].sort((a, b) =>
    (presetOrder.get(a.id) ?? userPresets.length) - (presetOrder.get(b.id) ?? userPresets.length),
  );

  return (
    <div className="settings-section">
      <div className="usage-platform-heading">
        <span className="settings-section-title">{t("settings.usage.clientsTitle")}</span>
        <button type="button" className="text-button" disabled={busy || supportedClients.length === 0} onClick={() => onChange(allClientsSelected ? [] : supportedClients)}>{allClientsSelected ? t("settings.usage.clearAll") : t("settings.usage.selectAll")}</button>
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
              {item.id === "copilot" && item.supported && <span className="usage-client-status">CLI</span>}
              {!item.supported && <span className="usage-client-status">{t("settings.usage.unsupported")}</span>}
            </label>
          );
        })}
      </div>
      {settings.availableClients.some((item) => !item.supported) && (
        <p className="usage-settings-hint">{t("settings.usage.unsupportedHint")}</p>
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
  const { locale, t } = useI18n();
  const [settings, setSettings] = useState<UsageSettingsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const operation = useSkillOperation(0);
  const { confirm, dialog: confirmDialog } = useConfirm();

  const scanning = operation.busy === "scan";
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
          setLoadError(err instanceof Error ? err.message : t("settings.usage.loadError"));
          setLoading(false);
        }
      });
    return () => controller.abort();
  }, [loadAttempt, t]);

  async function save(next: UsageSettingsData, notice?: string) {
    setLoadError("");
    await operation.run(t("settings.usage.busySave"), async () => {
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
    await operation.run(t("settings.usage.busyRestore"), async () => {
      const res = await setSkillUsageExclusion<Partial<UsageSettingsData>>({ workspacePath, workspaceScope, excluded: false });
      setSettings(normalizeSettings(res));
      window.dispatchEvent(new Event("skillhub-usage-changed"));
      operation.setNotice(t("settings.usage.restoredNotice"));
    });
  }

  async function runScan(force: boolean) {
    if (force) {
      const confirmed = await confirm({
        title: t("settings.usage.rebuildTitle"),
        message: t("settings.usage.rebuildMessage", { days: settings?.lookbackDays ?? 30 }),
        confirmLabel: t("settings.usage.rebuildTitle"),
        danger: true,
      });
      if (!confirmed) return;
    }
    setLoadError("");
    await operation.run("scan", async () => {
      try {
        const res = await scanSkillUsage<{ settings?: Partial<UsageSettingsData>; newEvents?: number }>({ force });
        if (res.settings) {
          setSettings(normalizeSettings(res.settings));
        }
        const count = res.newEvents ?? 0;
        if (force) {
          operation.setNotice(t("settings.usage.rebuildDone", { count }));
        } else if (count === 0) {
          operation.setNotice(t("settings.usage.scanEmpty"));
        } else {
          operation.setNotice(t("settings.usage.scanAdded", { count }));
        }
      } finally {
        window.dispatchEvent(new Event("skillhub-usage-changed"));
      }
    });
  }

  async function handleClear() {
    const confirmed = await confirm({
      title: t("settings.usage.clearTitle"),
      message: t("settings.usage.clearMessage"),
      confirmLabel: t("settings.usage.clearConfirm"),
      danger: true,
    });
    if (!confirmed) return;

    await operation.run(t("settings.usage.busyClear"), async () => {
      const res = await clearSkillUsage<Partial<UsageSettingsData>>({});
      setSettings(normalizeSettings(res));
      window.dispatchEvent(new Event("skillhub-usage-changed"));
      operation.setNotice(t("settings.usage.clearDone"));
    });
  }

  if (loading) {
    return (
      <div className="settings-section">
        <p role="status"><Loading>{t("settings.usage.loading")}</Loading></p>
      </div>
    );
  }

  if (!settings) {
    return (
      <div className="settings-section">
        <p className="inline-alert" role="alert">{loadError}</p>
        <button type="button" className="secondary" onClick={() => { setLoading(true); setLoadAttempt((value) => value + 1); }}>{t("common.retry")}</button>
      </div>
    );
  }

  if (showExclusions) {
    return (
      <div className="usage-exclusions">
        <p className="usage-settings-hint">{t("settings.usage.exclusionsHint")}</p>
        {settings.exclusions.length > 0 ? (
          <div className="usage-exclusion-list" role="region" aria-label={t("settings.title.usageExclusions")} tabIndex={0}>
            {settings.exclusions.map((item) => (
              <div className="usage-exclusion-item" key={`${item.workspaceScope}:${item.workspacePath}`}>
                <code>{item.workspacePath}</code>
                <button type="button" className="text-button" disabled={busy} onClick={() => void restoreExclusion(item.workspacePath, item.workspaceScope)}>{t("settings.usage.restore")}</button>
              </div>
            ))}
          </div>
        ) : <p className="usage-settings-hint">{t("settings.usage.exclusionsEmpty")}</p>}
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
            onChange={(event) => void save({ ...settings, enabled: event.target.checked }, event.target.checked ? t("settings.usage.enableNotice") : t("settings.usage.disableNotice"))}
          />
          <span>{t("settings.usage.enable")}</span>
        </label>
        <p className="usage-settings-hint">{t("settings.usage.enableHint")}</p>
      </div>

      <UsageClients settings={settings} busy={busy} onChange={(clients) => void save({ ...settings, clients }, t("settings.usage.rangeUpdated"))} />

      <div className="settings-section">
        <label className="field-group">
          <span>{t("settings.usage.lookback")}</span>
          <select
            value={settings.lookbackDays}
            disabled={busy}
            onChange={(event) => void save({ ...settings, lookbackDays: Number(event.target.value) }, t("settings.usage.lookbackUpdated"))}
          >
            <option value={7}>{t("settings.usage.days", { days: 7 })}</option>
            <option value={30}>{t("settings.usage.days", { days: 30 })}</option>
            <option value={90}>{t("settings.usage.days", { days: 90 })}</option>
          </select>
        </label>
      </div>

      <div className="settings-section">
        <div className="usage-platform-heading">
          <span className="settings-section-title">{t("settings.title.usageExclusions")} <span className="usage-exclusion-count">{t("settings.usage.excludedCount", { count: settings.exclusions.length })}</span></span>
          <button type="button" className="text-button" disabled={busy || settings.exclusions.length === 0} onClick={() => { operation.dismiss(); onFeedback?.({}); onShowExclusions(); }}>{t("settings.usage.viewDetails")}</button>
        </div>
      </div>

      <details className="settings-section usage-status-card">
        <summary>{t("settings.usage.scanDetails")}</summary>
        <dl className="usage-status-meta">
          <div>
            <dt>{t("settings.usage.lastScanned")}</dt>
            <dd>{formatUnixTime(locale, settings.lastScannedAt, t("settings.usage.notScanned"))}</dd>
          </div>
          <div>
            <dt>{t("settings.usage.totalEvents")}</dt>
            <dd>{t("settings.usage.totalEventsValue", { count: settings.totalEvents })}</dd>
          </div>
          <div>
            <dt>{t("settings.usage.trackedFiles")}</dt>
            <dd>{t("settings.usage.trackedFilesValue", { count: settings.trackedFiles })}</dd>
          </div>
        </dl>
        {settings.lastScanError && (
          <p className="inline-alert" role="alert">{t("settings.usage.lastScanError", { error: settings.lastScanError })}</p>
        )}
        <div className="action-row usage-scan-actions">
          <button type="button" disabled={!canScan} onClick={() => void runScan(false)}>
            {scanning ? t("settings.usage.scanning") : t("settings.usage.updateNow")}
          </button>
          <button type="button" className="secondary" disabled={!canScan} onClick={() => void runScan(true)}>
            {t("settings.usage.rebuildTitle")}
          </button>
          <button type="button" className="secondary danger-text" disabled={busy || (settings.totalEvents === 0 && settings.trackedFiles === 0)} onClick={() => void handleClear()}>
            {t("settings.usage.clearStats")}
          </button>
        </div>
        <p className="hint">{t("settings.usage.rebuildHint")}</p>
      </details>

      {confirmDialog}
    </div>
  );
}
