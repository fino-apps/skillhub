import { useEffect, useState, type FormEvent } from "react";
import { getGitHubUpdateSettings, setGitHubUpdateSettings } from "@/generated/api-client";
import { normalizeGitHubSettings, type GitHubSettings } from "./github-update-types";
import { message, withRequestTimeout } from "./library-api";
import { Loading } from "./loading";
import { OperationFeedback } from "./skill-ui";
import type { GitHubLibraryCheck } from "./use-github-library-check";

export function GitHubUpdateSettings({ check, onBusyChange }: { check: GitHubLibraryCheck; onBusyChange?: (busy: boolean) => void }) {
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<GitHubSettings | null>(null);
  const [savedSettings, setSavedSettings] = useState<GitHubSettings | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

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
        setError("");
        setLoading(false);
      } catch (err) {
        if (controller.signal.aborted) return;
        const detail = message(err);
        setError(detail ? `无法读取更新设置（${detail}），正在重试。` : "无法读取更新设置，正在重试。");
        setLoading(false);
        timer = window.setTimeout(load, 5000);
      }
    }
    void load();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, []);

  const changed = !!settings && !!savedSettings && (
    settings.enabled !== savedSettings.enabled
    || settings.intervalHours !== savedSettings.intervalHours
    || settings.autoSave !== savedSettings.autoSave
  );

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!settings || !changed || saving || check.manualActive) return;
    setSaving(true);
    setError("");
    try {
      const current = normalizeGitHubSettings(await withRequestTimeout(
        (signal) => setGitHubUpdateSettings<GitHubSettings>(settings, { signal }),
      ));
      setSettings(current);
      setSavedSettings(current);
      setSaved(true);
      window.dispatchEvent(new Event("skillhub-update-settings-changed"));
    } catch (err) {
      setError(err instanceof DOMException && err.name === "TimeoutError" ? "无法确认设置是否保存，请重新打开设置查看。" : message(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="form-stack">
      <p className="hint">检查来自 GitHub 的技能。发现新版本后，可在技能库「有更新」中查看。</p>
      {loading && <p role="status"><Loading>读取中…</Loading></p>}
      <OperationFeedback error={error || check.error} dismiss={() => { setError(""); check.dismissError(); }} />
      {settings && (
        <form className="form-stack" onSubmit={save} onChange={() => setSaved(false)}>
          <div>
            <label className="setting-row">
              <span>自动检查更新</span>
              <input type="checkbox" checked={settings.enabled} disabled={saving || check.manualActive} onChange={(event) => setSettings({ ...settings, enabled: event.target.checked })} />
            </label>
            {settings.enabled && (
              <>
                <label className="setting-row">
                  <span>检查间隔</span>
                  <select value={settings.intervalHours} disabled={saving || check.manualActive} onChange={(event) => setSettings({ ...settings, intervalHours: Number(event.target.value) })}>
                    <option value={1}>每小时</option>
                    <option value={24}>每天</option>
                    <option value={168}>每周</option>
                  </select>
                </label>
                <label className="setting-row">
                  <span>自动保存新版本</span>
                  <input type="checkbox" checked={settings.autoSave} disabled={saving || check.manualActive} onChange={(event) => setSettings({ ...settings, autoSave: event.target.checked })} />
                </label>
                <p className="hint">自动保存只会增加版本，不会切换默认版本或替换已安装的文件。</p>
              </>
            )}
          </div>
          {changed && <p className="hint">保存设置后再检查。</p>}
          <div className="dialog-actions github-update-actions">
            <button type="button" className="secondary" aria-live="polite" disabled={saving || check.manualActive || changed} onClick={() => void check.start()}>
              {check.manualActive ? <Loading>{check.overallLabel}</Loading> : "立即检查"}
            </button>
            <button type="submit" disabled={saving || check.manualActive || !changed}>
              <span aria-live="polite">{saving ? <Loading>保存中…</Loading> : saved ? "已保存" : "保存设置"}</span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
