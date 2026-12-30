import { useEffect, useState, type FormEvent } from "react";
import { getProxySettings, setProxySettings, testProxyConnection } from "@/generated/api-client";
import { useI18n } from "@/i18n/context";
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
  const { t } = useI18n();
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
        onFeedback?.({ notice: t("settings.proxy.testOk", { latency: result.latencyMs ?? 0 }) });
      } else {
        onFeedback?.({ error: result.error ? t("settings.proxy.testFailedDetail", { error: result.error }) : t("settings.proxy.testFailed") });
      }
    } catch (err) {
      onFeedback?.({ error: message(err) });
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="form-stack">
      <p className="hint">{t("settings.proxy.intro")}</p>
      {loading && <p role="status"><Loading>{t("common.loading")}</Loading></p>}
      {settings && (
        <form className="form-stack" onSubmit={save} onChange={() => { setSaved(false); onFeedback?.({}); }}>
          <div className="field-stack">
            <span className="field-label">{t("settings.proxy.mode")}</span>
            <SegmentedControl
              label={t("settings.proxy.mode")}
              disabled={!!busy}
              value={settings.mode}
              items={[
                { value: "system", label: t("settings.proxy.modeSystem") },
                { value: "manual", label: t("settings.proxy.modeManual") },
                { value: "off", label: t("settings.proxy.modeOff") },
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
              <span className="field-label">{t("settings.proxy.url")}</span>
              <input
                type="text"
                value={settings.proxyUrl}
                disabled={!!busy}
                placeholder={t("settings.proxy.urlPlaceholder")}
                onChange={(event) => setSettings({ ...settings, proxyUrl: event.target.value })}
              />
            </label>
          )}
          {settings.mode !== "system" && (
            <details className="disclosure">
              <summary>{t("settings.proxy.advanced")}</summary>
              <div className="field-group">
                {settings.mode === "manual" && (
                  <label className="field-stack">
                    <span className="hint">{t("settings.proxy.urlHint")}</span>
                    <span className="field-label">{t("settings.proxy.noProxy")}</span>
                    <input
                      type="text"
                      value={settings.noProxy}
                      disabled={!!busy}
                      placeholder={defaultNoProxy}
                      onChange={(event) => setSettings({ ...settings, noProxy: event.target.value })}
                    />
                    <span className="hint">{t("settings.proxy.noProxyHint")}</span>
                  </label>
                )}
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={settings.applyToSubprocesses}
                    disabled={!!busy}
                    onChange={(event) => setSettings({ ...settings, applyToSubprocesses: event.target.checked })}
                  />
                  <span>{t("settings.proxy.applyToSubprocesses")}</span>
                </label>
              </div>
            </details>
          )}

          <label className="field-stack">
            <span className="field-label">{t("settings.proxy.githubMirror")}</span>
            <input
              type="url"
              value={settings.githubMirrorUrl}
              disabled={!!busy}
              placeholder={t("settings.proxy.githubMirrorPlaceholder")}
              onChange={(event) => setSettings({ ...settings, githubMirrorUrl: event.target.value })}
            />
            <span className="hint">{t("settings.proxy.githubMirrorHint")}</span>
          </label>

          <div className="dialog-actions github-update-actions">
            <button type="button" className="secondary" disabled={!!busy} onClick={() => void testConnection()}>
              {busy === "test" ? <Loading>{t("settings.proxy.testing")}</Loading> : t("settings.proxy.testConnection")}
            </button>
            <button type="submit" disabled={!!busy || !changed}>
              <span aria-live="polite">{busy === "save" ? <Loading>{t("common.saving")}</Loading> : saved ? t("common.saved") : t("common.saveSettings")}</span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
