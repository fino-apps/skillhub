import { Check } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { getGitHubUpdateSettings, setGitHubUpdateSettings } from "@/generated/api-client";
import { normalizeGitHubSettings, type GitHubSettings } from "./github-update-types";
import { message } from "./library-api";
import { Loading } from "./loading";
import { Failure } from "./skill-ui";
import type { GitHubLibraryCheck } from "./use-github-library-check";

export function GitHubUpdateSettings({ check, onBusyChange }: { check: GitHubLibraryCheck; onBusyChange?: (busy: boolean) => void }) {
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
    void getGitHubUpdateSettings<GitHubSettings>({}, { signal: controller.signal }).then((result) => {
      const current = normalizeGitHubSettings(result);
      setSettings(current);
      setSavedSettings(current);
    }, (err) => {
      if (!controller.signal.aborted) setError(message(err));
    });
    return () => controller.abort();
  }, []);

  const changed = !!settings && !!savedSettings && (
    settings.enabled !== savedSettings.enabled
    || settings.intervalHours !== savedSettings.intervalHours
    || settings.autoSave !== savedSettings.autoSave
  );

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!settings || !changed || saving) return;
    setSaving(true);
    setError("");
    try {
      const current = normalizeGitHubSettings(await setGitHubUpdateSettings<GitHubSettings>(settings));
      setSettings(current);
      setSavedSettings(current);
      setSaved(true);
      window.dispatchEvent(new Event("skillhub-update-settings-changed"));
    } catch (err) {
      setError(message(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="form-stack">
      <p className="hint">手动检查所有 GitHub 来源的 Skill，结果在技能库「有更新」中查看。自动保存的新版本不会替换默认版本。</p>
      {!settings && !error && <p role="status"><Loading>读取中…</Loading></p>}
      <Failure error={error} />
      <Failure error={check.error} />
      {settings && (
        <form className="form-stack" onSubmit={save} onChange={() => setSaved(false)}>
          <div>
            <label className="setting-row">
              <span>自动检查</span>
              <input type="checkbox" checked={settings.enabled} disabled={saving} onChange={(event) => setSettings({ ...settings, enabled: event.target.checked })} />
            </label>
            <label className="setting-row">
              <span>检查间隔</span>
              <select value={settings.intervalHours} disabled={saving || !settings.enabled} onChange={(event) => setSettings({ ...settings, intervalHours: Number(event.target.value) })}>
                <option value={1}>每小时</option>
                <option value={24}>每天</option>
                <option value={168}>每周</option>
              </select>
            </label>
            <label className="setting-row">
              <span>自动保存新版本</span>
              <input type="checkbox" checked={settings.autoSave} disabled={saving || !settings.enabled} onChange={(event) => setSettings({ ...settings, autoSave: event.target.checked })} />
            </label>
          </div>
          <div className="dialog-actions github-update-actions">
            <button type="button" className="secondary" disabled={saving || check.active || check.state === "completed"} onClick={() => void check.start()}>
              <span role="status">
                {check.active ? <Loading>{check.label}</Loading>
                  : check.state === "completed" ? <span className="icon-button"><Check size={15} strokeWidth={1.7} aria-hidden="true" />检查完成</span>
                  : check.state === "failed" ? "重试检查" : "立即检查"}
              </span>
            </button>
            <button type="submit" disabled={saving || !changed}>
              <span aria-live="polite">{saving ? <Loading>保存中…</Loading> : saved ? "已保存" : "保存设置"}</span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
