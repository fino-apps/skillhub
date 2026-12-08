import { useEffect, useState, type FormEvent } from "react";
import { checkGitHubUpdates, getGitHubUpdateSettings, setGitHubUpdateSettings } from "@/generated/api-client";
import { normalizeGitHubSettings, type GitHubSettings } from "./github-update-types";
import { message } from "./library-api";
import { Loading } from "./loading";
import { Failure } from "./skill-ui";

export function GitHubUpdateSettings({ onBusyChange }: { onBusyChange?: (busy: boolean) => void }) {
  const [settings, setSettings] = useState<GitHubSettings | null>(null);
  const [savedSettings, setSavedSettings] = useState<GitHubSettings | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    onBusyChange?.(!!busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);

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
    if (!settings || !changed || busy) return;
    setBusy("save");
    setError("");
    setNotice("");
    try {
      const current = normalizeGitHubSettings(await setGitHubUpdateSettings<GitHubSettings>(settings));
      setSettings(current);
      setSavedSettings(current);
      setSaved(true);
      window.dispatchEvent(new Event("skillhub-update-settings-changed"));
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy("");
    }
  }

  async function check() {
    setBusy("check");
    setError("");
    setNotice("");
    try {
      await checkGitHubUpdates({});
      setNotice("检查已开始，可稍后在各 Skill 版本页查看结果。");
      window.dispatchEvent(new Event("skillhub-update-checked"));
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="form-stack">
      <p className="hint">服务运行时可定期检查 GitHub Skill；新版本保存到技能库，不改变默认版本和工作区。</p>
      {!settings && !error && <p role="status"><Loading>读取中…</Loading></p>}
      <Failure error={error} />
      {settings && (
        <form className="form-stack" onSubmit={save} onChange={() => setSaved(false)}>
          <div>
            <label className="setting-row">
              <span>自动检查</span>
              <input type="checkbox" checked={settings.enabled} disabled={!!busy} onChange={(event) => setSettings({ ...settings, enabled: event.target.checked })} />
            </label>
            <label className="setting-row">
              <span>检查间隔</span>
              <select value={settings.intervalHours} disabled={!!busy || !settings.enabled} onChange={(event) => setSettings({ ...settings, intervalHours: Number(event.target.value) })}>
                <option value={1}>每小时</option>
                <option value={24}>每天</option>
                <option value={168}>每周</option>
              </select>
            </label>
            <label className="setting-row">
              <span>自动保存新版本</span>
              <input type="checkbox" checked={settings.autoSave} disabled={!!busy || !settings.enabled} onChange={(event) => setSettings({ ...settings, autoSave: event.target.checked })} />
            </label>
          </div>
          <div className="dialog-actions github-update-actions">
            <button type="button" className="secondary" disabled={!!busy} onClick={() => void check()}>
              {busy === "check" ? <Loading>检查中…</Loading> : "立即检查"}
            </button>
            <button type="submit" disabled={!!busy || !changed}>
              <span aria-live="polite">{busy === "save" ? <Loading>保存中…</Loading> : saved ? "已保存" : "保存设置"}</span>
            </button>
          </div>
        </form>
      )}
      {notice && <p className="hint" role="status">{notice}</p>}
    </div>
  );
}
