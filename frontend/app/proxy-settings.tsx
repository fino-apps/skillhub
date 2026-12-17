import { useEffect, useState, type FormEvent } from "react";
import { getProxySettings, setProxySettings, testProxyConnection } from "@/generated/api-client";
import { message } from "./library-api";
import { Loading } from "./loading";
import { OperationFeedback, SegmentedControl } from "./skill-ui";

export type ProxyMode = "system" | "manual" | "off";

export type ProxySettingsState = {
  mode: ProxyMode;
  proxyUrl: string;
  noProxy: string;
  applyToSubprocesses: boolean;
};

type TestProxyResponse = {
  ok?: boolean;
  latencyMs?: number;
  target?: string;
  error?: string;
};

const defaultNoProxy = "localhost,127.0.0.1,::1";

function normalizeProxySettings(raw: Partial<ProxySettingsState> | null | undefined): ProxySettingsState {
  const mode = raw?.mode === "manual" || raw?.mode === "off" ? raw.mode : "system";
  return {
    mode,
    proxyUrl: typeof raw?.proxyUrl === "string" ? raw.proxyUrl : "",
    noProxy: typeof raw?.noProxy === "string" ? raw.noProxy : defaultNoProxy,
    applyToSubprocesses: raw?.applyToSubprocesses ?? true,
  };
}

export function ProxySettings({ onBusyChange }: { onBusyChange?: (busy: boolean) => void }) {
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<ProxySettingsState | null>(null);
  const [savedSettings, setSavedSettings] = useState<ProxySettingsState | null>(null);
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
    void getProxySettings<ProxySettingsState>({}, { signal: controller.signal }).then((result) => {
      const current = normalizeProxySettings(result);
      setSettings(current);
      setSavedSettings(current);
      setLoading(false);
    }, (err) => {
      if (!controller.signal.aborted) { setError(message(err)); setLoading(false); }
    });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const changed = !!settings && !!savedSettings && (
    settings.mode !== savedSettings.mode
    || settings.proxyUrl !== savedSettings.proxyUrl
    || settings.noProxy !== savedSettings.noProxy
    || settings.applyToSubprocesses !== savedSettings.applyToSubprocesses
  );

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!settings || !changed || busy) return;
    setBusy("save");
    setError("");
    setNotice("");
    try {
      const current = normalizeProxySettings(await setProxySettings<ProxySettingsState>(settings));
      setSettings(current);
      setSavedSettings(current);
      setSaved(true);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy("");
    }
  }

  async function testConnection() {
    if (!settings || busy) return;
    setBusy("test");
    setError("");
    setNotice("");
    try {
      const result = await testProxyConnection<TestProxyResponse>({
        mode: settings.mode,
        proxyUrl: settings.proxyUrl,
        noProxy: settings.noProxy,
        target: "github",
      });
      if (result.ok) {
        setNotice(`GitHub 连接成功（${result.latencyMs ?? 0} ms）。`);
      } else {
        setError(result.error ? `连接测试失败：${result.error}` : "连接测试失败，请检查代理配置。");
      }
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="form-stack">
      <p className="hint">用于 GitHub 仓库拉取、skills.sh 发现与榜单，以及外部 MCP 服务连接；保存后立即生效。</p>
      {loading && <p role="status"><Loading>读取中…</Loading></p>}
      {settings && (
        <form className="form-stack" onSubmit={save} onChange={() => setSaved(false)}>
          <div className="field-stack">
            <span className="field-label">代理模式</span>
            <SegmentedControl
              label="代理模式"
              value={settings.mode}
              items={[
                { value: "system", label: "跟随系统" },
                { value: "manual", label: "手动配置" },
                { value: "off", label: "直连" },
              ]}
              onChange={(value) => {
                const mode: ProxyMode = value === "manual" || value === "off" ? value : "system";
                setSaved(false);
                setError("");
                setNotice("");
                setSettings({
                  ...settings,
                  mode,
                  noProxy: mode === "manual" && !settings.noProxy ? defaultNoProxy : settings.noProxy,
                });
              }}
            />
          </div>

          {settings.mode === "manual" && (
            <>
              <label className="field-stack">
                <span className="field-label">代理地址</span>
                <input
                  type="text"
                  value={settings.proxyUrl}
                  disabled={!!busy}
                  placeholder="http://127.0.0.1:7890 或 socks5://127.0.0.1:7891"
                  onChange={(event) => setSettings({ ...settings, proxyUrl: event.target.value })}
                />
                <span className="hint">支持 http://、https://、socks5://、socks5h://（含可选 user:pass@ 鉴权）。</span>
              </label>

              <label className="field-stack">
                <span className="field-label">绕过地址（No Proxy）</span>
                <input
                  type="text"
                  value={settings.noProxy}
                  disabled={!!busy}
                  placeholder={defaultNoProxy}
                  onChange={(event) => setSettings({ ...settings, noProxy: event.target.value })}
                />
                <span className="hint">多个域名或网段以逗号分隔，建议保留本地回环地址。</span>
              </label>
            </>
          )}

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={settings.applyToSubprocesses}
              disabled={!!busy || settings.mode === "system"}
              onChange={(event) => setSettings({ ...settings, applyToSubprocesses: event.target.checked })}
            />
            <span>同步应用到 MCP（npx）与本地分析命令</span>
          </label>

          <div className="dialog-actions github-update-actions">
            <button type="button" className="secondary" disabled={!!busy} onClick={() => void testConnection()}>
              {busy === "test" ? <Loading>测试中…</Loading> : "GitHub 测试"}
            </button>
            <button type="submit" disabled={!!busy || !changed}>
              <span aria-live="polite">{busy === "save" ? <Loading>保存中…</Loading> : saved ? "已保存" : "保存设置"}</span>
            </button>
          </div>
        </form>
      )}
      <OperationFeedback error={error} notice={notice} floating dismiss={() => { setError(""); setNotice(""); }} />
    </div>
  );
}
