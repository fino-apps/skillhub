import { useEffect, useState, type FormEvent } from "react";
import { getGitHubUpdateSettings, setGitHubUpdateSettings } from "@/generated/api-client";
import { useI18n } from "@/i18n/context";
import { normalizeGitHubSettings, type GitHubSettings } from "./github-update-types";
import { message, withRequestTimeout } from "./library-api";
import { Loading } from "./loading";
import type { GitHubLibraryCheck } from "./use-github-library-check";

export function GitHubUpdateSettings({
  check,
  onBusyChange,
  onFeedback,
}: {
  check: GitHubLibraryCheck;
  onBusyChange?: (busy: boolean) => void;
  onFeedback?: (feedback: { error?: string; notice?: string }) => void;
}) {
  const { t } = useI18n();
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<GitHubSettings | null>(null);
  const [savedSettings, setSavedSettings] = useState<GitHubSettings | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    onBusyChange?.(saving);
    return () => onBusyChange?.(false);
  }, [saving, onBusyChange]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number;
    async function load() {
      try {
        const result = await withRequestTimeout(
          (signal) => getGitHubUpdateSettings<GitHubSettings>({}, { signal }),
          10_000,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        const current = normalizeGitHubSettings(result);
        setSettings(current);
        setSavedSettings(current);
        onFeedback?.({});
        setLoading(false);
      } catch (err) {
        if (controller.signal.aborted) return;
        const detail = message(err);
        onFeedback?.({ error: detail ? t("settings.updates.loadErrorDetail", { detail }) : t("settings.updates.loadError") });
        setLoading(false);
        timer = window.setTimeout(load, 5000);
      }
    }
    void load();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [onFeedback, t]);

  const changed = !!settings && !!savedSettings && (
    settings.enabled !== savedSettings.enabled
    || settings.intervalHours !== savedSettings.intervalHours
    || settings.autoSave !== savedSettings.autoSave
  );

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!settings || !changed || saving || check.manualActive) return;
    setSaving(true);
    onFeedback?.({});
    try {
      const current = normalizeGitHubSettings(await withRequestTimeout(
        (signal) => setGitHubUpdateSettings<GitHubSettings>(settings, { signal }),
      ));
      setSettings(current);
      setSavedSettings(current);
      setSaved(true);
      window.dispatchEvent(new Event("skillhub-update-settings-changed"));
    } catch (err) {
      onFeedback?.({ error: err instanceof DOMException && err.name === "TimeoutError" ? t("settings.updates.saveTimeout") : message(err) });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="form-stack">
      <p className="hint">{t("settings.updates.intro")}</p>
      {loading && <p role="status"><Loading>{t("common.loading")}</Loading></p>}
      {settings && (
        <form className="form-stack" onSubmit={save} onChange={() => setSaved(false)}>
          <div>
            <label className="setting-row">
              <span>{t("settings.updates.autoCheck")}</span>
              <input type="checkbox" checked={settings.enabled} disabled={saving || check.manualActive} onChange={(event) => setSettings({ ...settings, enabled: event.target.checked })} />
            </label>
            {settings.enabled && (
              <>
                <label className="setting-row">
                  <span>{t("settings.updates.interval")}</span>
                  <select value={settings.intervalHours} disabled={saving || check.manualActive} onChange={(event) => setSettings({ ...settings, intervalHours: Number(event.target.value) })}>
                    <option value={1}>{t("settings.updates.intervalHourly")}</option>
                    <option value={24}>{t("settings.updates.intervalDaily")}</option>
                    <option value={168}>{t("settings.updates.intervalWeekly")}</option>
                  </select>
                </label>
                <label className="setting-row">
                  <span>{t("settings.updates.autoSave")}</span>
                  <input type="checkbox" checked={settings.autoSave} disabled={saving || check.manualActive} onChange={(event) => setSettings({ ...settings, autoSave: event.target.checked })} />
                </label>
                <p className="hint">{t("settings.updates.autoSaveHint")}</p>
              </>
            )}
          </div>
          {changed && <p className="hint">{t("settings.updates.saveBeforeCheck")}</p>}
          <div className="dialog-actions github-update-actions">
            <button type="button" className="secondary" aria-live="polite" disabled={saving || check.manualActive || changed} onClick={() => void check.start()}>
              {check.manualActive ? <Loading>{check.overallLabel}</Loading> : t("settings.updates.checkNow")}
            </button>
            <button type="submit" disabled={saving || check.manualActive || !changed}>
              <span aria-live="polite">{saving ? <Loading>{t("common.saving")}</Loading> : saved ? t("common.saved") : t("common.saveSettings")}</span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
