import { Download, ExternalLink, RefreshCw, RotateCw } from "lucide-react";
import { lazy, Suspense, useEffect } from "react";
import type { Locale, TranslationKey } from "@/i18n";
import { useI18n } from "@/i18n/context";
import { Loading } from "./loading";
import { formatVersionLabel, type AppUpdateState } from "./use-app-update";

const ReleaseNotes = lazy(async () => {
  const [{ default: ReactMarkdown }, { default: remarkGfm }] = await Promise.all([
    import("react-markdown"),
    import("remark-gfm"),
  ]);
  return {
    default: ({ content }: { content: string }) => (
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{content}</ReactMarkdown>
    ),
  };
});

function formatTimestamp(locale: Locale, value?: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(locale, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatBytes(value?: number): string {
  if (!value || value <= 0) return "0 MB";
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(0)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function desktopLabelKey(platform?: string): TranslationKey {
  switch (platform) {
    case "darwin":
      return "settings.about.platformDarwin";
    case "windows":
      return "settings.about.platformWindows";
    case "linux":
      return "settings.about.platformLinux";
    default:
      return "settings.about.platformDesktop";
  }
}

export function AboutSettings({ appUpdate, onBusyChange }: { appUpdate: AppUpdateState; onBusyChange?: (busy: boolean) => void }) {
  const { locale, t } = useI18n();
  const { info, update, status, checking, error, isSkipped, checkForUpdate, installUpdate, relaunch, skipVersion } = appUpdate;
  const currentLabel = formatVersionLabel(info?.version) || t("common.loading");
  const latestLabel = formatVersionLabel(update?.latestVersion);
  const releasesUrl = update?.releaseUrl || info?.releasesUrl || "https://github.com/fino-apps/skillhub/releases";
  const downloadUrl = update?.downloadUrl || releasesUrl;
  const canSelfUpdate = !!info?.updateSupported && update?.mode !== "manual";
  const isInstalling = status.state === "starting" || status.state === "checking" || status.state === "downloading";
  const isReady = status.state === "ready" && !!status.canRelaunch;
  const totalBytes = Number(status.totalBytes) || 0;
  const downloadedBytes = Number(status.downloadedBytes) || 0;
  const progressPercent = totalBytes > 0 ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100)) : 0;

  useEffect(() => {
    onBusyChange?.(checking || isInstalling);
  }, [checking, isInstalling, onBusyChange]);

  const metaParts = [
    info?.isDesktop ? t(desktopLabelKey(info.platform)) : t("settings.about.platformWeb"),
    info?.platform && info?.arch ? `${info.platform}/${info.arch}` : "",
    info?.gitHash ? info.gitHash : "",
  ].filter(Boolean);
  const isMac = info?.platform === "darwin";
  const isWindows = info?.platform === "windows";

  return (
    <div className="about-settings">
      <div className="settings-section">
        <div className="settings-section-row">
          <div className="settings-section-meta">
            <span className="settings-section-title">
              skillhub <span className="about-version-badge">{currentLabel}</span>
            </span>
            {metaParts.length > 0 && <p className="hint">{metaParts.join(" · ")}</p>}
            {info?.buildTime && <p className="hint">{t("settings.about.buildTime", { time: info.buildTime })}</p>}
          </div>
          <button
            type="button"
            className="secondary"
            disabled={checking || isInstalling || isReady}
            onClick={() => void checkForUpdate()}
          >
            {checking ? (
              <Loading>{t("settings.about.checking")}</Loading>
            ) : (
              <>
                <RefreshCw className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /> {t("settings.about.checkUpdate")}
              </>
            )}
          </button>
        </div>
        {update?.checkedAt && (
          <p className="hint">{t("settings.about.lastChecked", { time: formatTimestamp(locale, update.checkedAt) })}</p>
        )}
        {error && <p className="about-status-error" role="alert">{error}</p>}
      </div>

      {update?.hasUpdate && (
        <div className="settings-section about-update-card">
          <div className="settings-section-row">
            <div className="settings-section-meta">
              <span className="settings-section-title">{t("settings.about.newVersion", { version: latestLabel })}</span>
              {update.publishedAt && <p className="hint">{t("settings.about.publishedAt", { time: formatTimestamp(locale, update.publishedAt) })}</p>}
            </div>
            <div className="action-row">
              {update.latestVersion && !isInstalling && !isReady && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => skipVersion(isSkipped ? "" : update.latestVersion!)}
                >
                  {isSkipped ? t("settings.about.unskip") : t("settings.about.skip")}
                </button>
              )}
              {canSelfUpdate ? (
                isReady ? (
                  <button type="button" onClick={() => void relaunch()}>
                    <RotateCw className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /> {t("settings.about.relaunch")}
                  </button>
                ) : (
                  <button type="button" disabled={isInstalling} onClick={() => void installUpdate()}>
                    {isInstalling ? (
                      <Loading>{totalBytes > 0 ? t("settings.about.downloadingPercent", { percent: progressPercent }) : t("settings.about.preparingUpdate")}</Loading>
                    ) : (
                      <>
                        <Download className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /> {t("settings.about.updateNow")}
                      </>
                    )}
                  </button>
                )
              ) : (
                <a className="button-link" href={downloadUrl} target="_blank" rel="noreferrer">
                  {t("settings.about.goDownload")} <ExternalLink className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" />
                </a>
              )}
            </div>
          </div>

          {isInstalling && (
            <div className="about-progress" role="status" aria-live="polite">
              <div className="about-progress-track">
                <div
                  className="about-progress-fill"
                  style={{ width: `${totalBytes > 0 ? progressPercent : 15}%` }}
                />
              </div>
              <p className="hint">
                {totalBytes > 0
                  ? t("settings.about.downloadedProgress", {
                    downloaded: formatBytes(downloadedBytes),
                    total: formatBytes(totalBytes),
                    percent: progressPercent,
                  })
                  : t("settings.about.downloadingVerify")}
              </p>
            </div>
          )}

          {isReady && (
            <p className="hint">{t("settings.about.readyHint", { version: formatVersionLabel(status.version) || latestLabel })}</p>
          )}

          {status.state === "failed" && status.error && (
            <p className="about-status-error" role="alert">
              {t("settings.about.autoUpdateFailed", { error: status.error })}
              {" "}
              <a className="text-button" href={downloadUrl} target="_blank" rel="noreferrer">
                {isMac ? t("settings.about.manualDownloadMac") : isWindows ? t("settings.about.manualDownloadWindows") : t("settings.about.manualDownloadOther")}
              </a>
            </p>
          )}

          {update.releaseNotes && (
            <div className="about-release-notes skill-markdown">
              <Suspense fallback={<p className="hint"><Loading>{t("common.loading")}</Loading></p>}>
                <ReleaseNotes content={update.releaseNotes} />
              </Suspense>
            </div>
          )}

          <p className="hint">
            {canSelfUpdate
              ? t("settings.about.selfUpdateHint")
              : isMac
                ? t("settings.about.macInstallHint")
                : isWindows
                  ? t("settings.about.windowsInstallHint")
                  : t("settings.about.otherInstallHint")}
          </p>
        </div>
      )}

      {!update?.hasUpdate && update?.checkedAt && (
        <div className="settings-section">
          <p className="hint">
            {info?.version === "dev" && latestLabel
              ? t("settings.about.devLatest", { version: latestLabel })
              : t("settings.about.upToDate")}
          </p>
        </div>
      )}

      <div className="settings-section">
        <a className="text-button about-release-link" href={releasesUrl} target="_blank" rel="noreferrer">
          {t("settings.about.viewReleases")} <ExternalLink className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" />
        </a>
      </div>
    </div>
  );
}
