import { Download, ExternalLink, RefreshCw, RotateCw } from "lucide-react";
import { useEffect } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Loading } from "./loading";
import { formatVersionLabel, type AppUpdateState } from "./use-app-update";

function formatTimestamp(value?: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", {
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

function formatDesktopLabel(platform?: string): string {
  switch (platform) {
    case "darwin":
      return "macOS 桌面版";
    case "windows":
      return "Windows 桌面版";
    case "linux":
      return "Linux 桌面版";
    default:
      return "桌面版";
  }
}

export function AboutSettings({ appUpdate, onBusyChange }: { appUpdate: AppUpdateState; onBusyChange?: (busy: boolean) => void }) {
  const { info, update, status, checking, error, isSkipped, checkForUpdate, installUpdate, relaunch, skipVersion } = appUpdate;
  const currentLabel = formatVersionLabel(info?.version) || "读取中…";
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
    info?.isDesktop ? formatDesktopLabel(info.platform) : "本地 Web 版",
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
            {info?.buildTime && <p className="hint">构建时间：{info.buildTime}</p>}
          </div>
          <button
            type="button"
            className="secondary"
            disabled={checking || isInstalling || isReady}
            onClick={() => void checkForUpdate()}
          >
            {checking ? (
              <Loading>检查中…</Loading>
            ) : (
              <>
                <RefreshCw className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /> 检查更新
              </>
            )}
          </button>
        </div>
        {update?.checkedAt && (
          <p className="hint">上次检查：{formatTimestamp(update.checkedAt)}</p>
        )}
        {error && <p className="about-status-error" role="alert">{error}</p>}
      </div>

      {update?.hasUpdate && (
        <div className="settings-section about-update-card">
          <div className="settings-section-row">
            <div className="settings-section-meta">
              <span className="settings-section-title">发现新版本 {latestLabel}</span>
              {update.publishedAt && <p className="hint">发布于 {formatTimestamp(update.publishedAt)}</p>}
            </div>
            <div className="action-row">
              {update.latestVersion && !isInstalling && !isReady && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => skipVersion(isSkipped ? "" : update.latestVersion!)}
                >
                  {isSkipped ? "取消跳过" : "跳过此版本"}
                </button>
              )}
              {canSelfUpdate ? (
                isReady ? (
                  <button type="button" onClick={() => void relaunch()}>
                    <RotateCw className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /> 重启并应用更新
                  </button>
                ) : (
                  <button type="button" disabled={isInstalling} onClick={() => void installUpdate()}>
                    {isInstalling ? (
                      <Loading>{totalBytes > 0 ? `正在下载 ${progressPercent}%` : "正在准备更新…"}</Loading>
                    ) : (
                      <>
                        <Download className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /> 立即更新
                      </>
                    )}
                  </button>
                )
              ) : (
                <a className="button-link" href={downloadUrl} target="_blank" rel="noreferrer">
                  前往下载 <ExternalLink className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" />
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
                  ? `已下载 ${formatBytes(downloadedBytes)} / ${formatBytes(totalBytes)}（${progressPercent}%）`
                  : "正在下载并校验签名…"}
              </p>
            </div>
          )}

          {isReady && (
            <p className="hint">新版本 {formatVersionLabel(status.version) || latestLabel} 已就绪并完成签名校验，重启后立即生效。</p>
          )}

          {status.state === "failed" && status.error && (
            <p className="about-status-error" role="alert">
              自动更新失败：{status.error}
              {" "}
              <a className="text-button" href={downloadUrl} target="_blank" rel="noreferrer">
                {isMac ? "手动下载 DMG" : isWindows ? "手动下载安装包" : "手动下载"}
              </a>
            </p>
          )}

          {update.releaseNotes && (
            <div className="about-release-notes skill-markdown">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{update.releaseNotes}</ReactMarkdown>
            </div>
          )}

          <p className="hint">
            {canSelfUpdate
              ? "更新过程会自动校验 Ed25519 签名（支持增量补丁），本地技能库数据不会丢失。"
              : isMac
                ? "下载新版本 DMG 后将 skillhub 拖入「应用程序」并替换旧版本，本地技能库数据不会丢失。"
                : isWindows
                  ? "下载新版本安装包后运行安装即可更新，本地技能库数据不会丢失。"
                  : "下载新版本后安装即可更新，本地技能库数据不会丢失。"}
          </p>
        </div>
      )}

      {!update?.hasUpdate && update?.checkedAt && (
        <div className="settings-section">
          <p className="hint">
            {info?.version === "dev" && latestLabel
              ? `当前为开发版本，最新正式版为 ${latestLabel}。`
              : "当前已是最新版本。"}
          </p>
        </div>
      )}

      <div className="settings-section">
        <a className="text-button about-release-link" href={releasesUrl} target="_blank" rel="noreferrer">
          查看 GitHub Releases <ExternalLink className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" />
        </a>
      </div>
    </div>
  );
}
