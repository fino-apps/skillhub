import { useEffect, useState, type FormEvent } from "react";
import { getProxySettings, setProxySettings, testProxyConnection } from "@/generated/api-client";
import { message } from "./library-api";
import { Loading } from "./loading";
import { SegmentedControl } from "./skill-ui";

export type ProxyMode = "system" | "manual" | "off";

export type ProxySettingsState = {
  mode: ProxyMode;
  proxyUrl: string;
  noProxy: string;
  applyToSubprocesses: boolean;
  githubMirrorUrl: string;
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
    githubMirrorUrl: typeof raw?.githubMirrorUrl === "string" ? raw.githubMirrorUrl : "",
  };
}

export function ProxySettings({
  onBusyChange,
  onFeedback,
}: {
  onBusyChange?: (busy: boolean) => void;
  onFeedback?: (feedback: { error?: string; notice?: string }) => void;
}) {
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<ProxySettingsState | null>(null);
  const [savedSettings, setSavedSettings] = useState<ProxySettingsState | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState("");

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
      if (!controller.signal.aborted) {
        onFeedback?.({ error: message(err) });
        setLoading(false);
      }
    });
    return () => controller.abort();
  }, [onFeedback]);

  const changed = !!settings && !!savedSettings && (
    settings.mode !== savedSettings.mode
    || settings.proxyUrl !== savedSettings.proxyUrl
    || settings.noProxy !== savedSettings.noProxy
    || settings.applyToSubprocesses !== savedSettings.applyToSubprocesses
    || settings.githubMirrorUrl !== savedSettings.githubMirrorUrl
  );

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!settings || !changed || busy) return;
    setBusy("save");
    onFeedback?.({});
    try {
      const current = normalizeProxySettings(await setProxySettings<ProxySettingsState>(settings));
      setSettings(current);
      setSavedSettings(current);
      setSaved(true);
    } catch (err) {
      onFeedback?.({ error: message(err) });
    } finally {
      setBusy("");
    }
  }

  async function testConnection() {
    if (!settings || busy) return;
    setBusy("test");
    onFeedback?.({});
    try {
      const result = await testProxyConnection<TestProxyResponse>({
        mode: settings.mode,
        proxyUrl: settings.proxyUrl,
        noProxy: settings.noProxy,
        githubMirrorUrl: settings.githubMirrorUrl,
        target: "github",
      });
      if (result.ok) {
        onFeedback?.({ notice: `GitHub 连接成功（${result.latencyMs ?? 0} ms）。` });
      } else {
        onFeedback?.({ error: result.error ? `连接测试失败：${result.error}` : "连接测试失败，请检查代理配置。" });
      }
    } catch (err) {
      onFeedback?.({ error: message(err) });
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="form-stack">
      <p className="hint">通常选择「跟随系统」即可。此设置影响社区浏览、技能下载和外部服务连接。</p>
      {loading && <p role="status"><Loading>读取中…</Loading></p>}
      {settings && (
        <form className="form-stack" onSubmit={save} onChange={() => { setSaved(false); onFeedback?.({}); }}>
          <div className="field-stack">
            <span className="field-label">代理模式</span>
            <SegmentedControl
              label="代理模式"
              disabled={!!busy}
              value={settings.mode}
              items={[
                { value: "system", label: "跟随系统" },
                { value: "manual", label: "手动配置" },
                { value: "off", label: "直连" },
              ]}
              onChange={(value) => {
                const mode: ProxyMode = value === "manual" || value === "off" ? value : "system";
                setSaved(false);
                onFeedback?.({});
                setSettings({
                  ...settings,
                  mode,
                  noProxy: mode === "manual" && !settings.noProxy ? defaultNoProxy : settings.noProxy,
                });
              }}
            />
          </div>

          {settings.mode === "manual" && (
            <label className="field-stack">
              <span className="field-label">代理地址</span>
              <input
                type="text"
                value={settings.proxyUrl}
                disabled={!!busy}
                placeholder="例如 http://127.0.0.1:7890"
                onChange={(event) => setSettings({ ...settings, proxyUrl: event.target.value })}
              />
            </label>
          )}
          {settings.mode !== "system" && (
            <details className="disclosure">
              <summary>高级连接选项</summary>
              <div className="field-group">
                {settings.mode === "manual" && (
                  <label className="field-stack">
                    <span className="hint">代理地址支持 http、https、socks5、socks5h，可包含用户名和密码。</span>
                    <span className="field-label">不使用代理的地址（No Proxy）</span>
                    <input
                      type="text"
                      value={settings.noProxy}
                      disabled={!!busy}
                      placeholder={defaultNoProxy}
                      onChange={(event) => setSettings({ ...settings, noProxy: event.target.value })}
                    />
                    <span className="hint">多个域名或网段用逗号分隔，建议保留本机地址。</span>
                  </label>
                )}
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={settings.applyToSubprocesses}
                    disabled={!!busy}
                    onChange={(event) => setSettings({ ...settings, applyToSubprocesses: event.target.checked })}
                  />
                  <span>同步用于 MCP（npx）与本地分析命令</span>
                </label>
              </div>
            </details>
          )}

          <label className="field-stack">
            <span className="field-label">GitHub 镜像加速地址（选填）</span>
            <input
              type="url"
              value={settings.githubMirrorUrl}
              disabled={!!busy}
              placeholder="默认留空，例如 https://mirror.example.com"
              onChange={(event) => setSettings({ ...settings, githubMirrorUrl: event.target.value })}
            />
            <span className="hint">仅对 GitHub 下载与检查请求生效，不会修改技能库中保存的原始仓库地址。请仅使用可信的第三方 HTTPS 镜像，镜像站点可能记录请求或返回非官方内容。</span>
          </label>

          <div className="dialog-actions github-update-actions">
            <button type="button" className="secondary" disabled={!!busy} onClick={() => void testConnection()}>
              {busy === "test" ? <Loading>测试中…</Loading> : "测试连接"}
            </button>
            <button type="submit" disabled={!!busy || !changed}>
              <span aria-live="polite">{busy === "save" ? <Loading>保存中…</Loading> : saved ? "已保存" : "保存设置"}</span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
