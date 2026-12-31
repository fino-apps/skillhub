import { ArrowLeft, BarChart3, ChevronRight, Download, Globe, Info, ListTodo, Palette, RefreshCw, TerminalSquare } from "lucide-react";
import { useCallback, useState } from "react";
import { Link } from "react-router-dom";
import { setGitHubUpdateSettings } from "@/generated/api-client";
import type { TranslationKey } from "@/i18n";
import { useI18n } from "@/i18n/context";
import { isDesktop } from "@/lib/config";
import { AboutSettings } from "./about-settings";
import { AppearanceSettings } from "./appearance-settings";
import { downloadAppBackup, readAppBackup, type AppSettings } from "./app-backup";
import { persistReplaceWorkspaces, writeSelectedWorkspace } from "./workspace-state";
import { GitHubUpdateSettings } from "./github-update-settings";
import type { GitHubLibraryCheck } from "./use-github-library-check";
import { formatVersionLabel, type AppUpdateState } from "./use-app-update";
import LibraryBackup, { downloadLibraryBackup } from "./library-backup";
import { Loading } from "./loading";
import { ProxySettings } from "./proxy-settings";
import { mergeSummaryText } from "./skill-merge";
import { Dialog, OperationFeedback, OverlayStack, SegmentedControl, useSkillOperation } from "./skill-ui";
import { UsageSettings } from "./usage-settings";

type Subview = "menu" | "appearance" | "updates" | "proxy" | "usage" | "backup" | "about";

const titleKeys: Record<Subview, TranslationKey> = {
  menu: "settings.title.menu",
  appearance: "settings.title.appearance",
  updates: "settings.title.updates",
  proxy: "settings.title.proxy",
  usage: "settings.title.usage",
  backup: "settings.title.backup",
  about: "settings.title.about",
};

const preferences = [
  ["appearance", Palette, "settings.desc.appearance"],
  ["updates", RefreshCw, "settings.desc.updates"],
  ["usage", BarChart3, "settings.desc.usage"],
  ["backup", Download, "settings.desc.backup"],
  ["proxy", Globe, "settings.desc.proxy"],
  ["about", Info, "settings.desc.about"],
] as const;

export default function SettingsDialog({ appUpdate, githubCheck, initialSubview = "menu", onClose, onImported }: { appUpdate: AppUpdateState; githubCheck: GitHubLibraryCheck; initialSubview?: Subview; onClose: () => void; onImported: () => void }) {
  const { t } = useI18n();
  const [subview, setSubview] = useState<Subview>(initialSubview);
  const [returned, setReturned] = useState<Exclude<Subview, "menu">>();
  const [backupMode, setBackupMode] = useState<"library" | "app">(initialSubview === "backup" ? "library" : "app");
  const appBackup = backupMode === "app";
  const [backupSettings, setBackupSettings] = useState<AppSettings>();
  const [restoreAppSettings, setRestoreAppSettings] = useState(false);
  const [subviewBusy, setSubviewBusy] = useState(false);
  const [usageExclusions, setUsageExclusions] = useState(false);
  const operation = useSkillOperation();
  const busy = !!operation.busy || subviewBusy;
  const feedbackError = operation.error || (subview === "updates" ? githubCheck.error : "");
  const showFeedback = useCallback((next: { error?: string; notice?: string }) => {
    operation.setError(next.error ?? "");
    operation.setNotice(next.notice ?? "");
  }, [operation.setError, operation.setNotice]);

  function dismissFeedback() {
    operation.dismiss();
    if (subview === "updates") githubCheck.dismissError();
  }

  function back() {
    operation.dismiss();
    if (usageExclusions) setUsageExclusions(false);
    else if (subview !== "menu") {
      setReturned(subview);
      setSubview("menu");
    }
  }

  const backLabel = usageExclusions ? t("settings.backToUsage") : t("settings.back");

  return (
    <Dialog
      title={subview === "usage" && usageExclusions ? t("settings.title.usageExclusions") : t(titleKeys[subview])}
      headerLeading={subview !== "menu" ? (
        <button
          key={usageExclusions ? "exclusions" : subview}
          type="button"
          className="dialog-back"
          aria-label={backLabel}
          title={backLabel}
          autoFocus
          disabled={busy}
          onClick={back}
        >
          <ArrowLeft size={16} strokeWidth={1.7} aria-hidden="true" />
        </button>
      ) : undefined}
      className={`settings-dialog${subview === "menu" ? " settings-dialog-menu" : ` settings-dialog-subview settings-dialog-${subview}`}`}
      disableClose={busy}
      dismissOnBackdrop
      focusDialog
      onClose={onClose}
    >
      {subview !== "menu" ? (
        <div className="settings-subview">
          {subview === "appearance" && <AppearanceSettings />}
          {subview === "updates" && <GitHubUpdateSettings check={githubCheck} onBusyChange={setSubviewBusy} onFeedback={showFeedback} />}
          {subview === "proxy" && <ProxySettings onBusyChange={setSubviewBusy} onFeedback={showFeedback} />}
          {subview === "usage" && <UsageSettings onBusyChange={setSubviewBusy} onFeedback={showFeedback} showExclusions={usageExclusions} onShowExclusions={() => setUsageExclusions(true)} />}
          {subview === "about" && <AboutSettings appUpdate={appUpdate} onBusyChange={setSubviewBusy} />}
          {subview === "backup" && (
            <>
              <SegmentedControl
                label={t("settings.backup.scope")}
                value={backupMode}
                disabled={busy}
                items={[{ value: "library", label: t("settings.backup.scopeLibrary") }, { value: "app", label: t("settings.backup.scopeApp") }]}
                onChange={(mode) => {
                  operation.dismiss();
                  setBackupMode(mode);
                  setBackupSettings(undefined);
                  setRestoreAppSettings(false);
                }}
              />
              <div className="settings-section">
                <div className="settings-section-row">
                  <div className="settings-section-meta">
                    <span className="settings-section-title">{appBackup ? t("settings.backup.appTitle") : t("settings.backup.libraryTitle")}</span>
                    <p className="hint">{appBackup ? t("settings.backup.appHint") : t("settings.backup.libraryHint")}</p>
                  </div>
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() => void operation.run("export", async () => {
                      await (appBackup ? downloadAppBackup() : downloadLibraryBackup());
                      operation.setNotice(t("settings.backup.exportNotice"));
                    })}
                  >
                    {operation.busy === "export" ? <Loading>{t("settings.backup.exporting")}</Loading> : t("settings.backup.export")}
                  </button>
                </div>
                <p className="hint">{t("settings.backup.excludeHint")}</p>
              </div>
              <div className="settings-section">
                <span className="settings-section-title">{t("settings.backup.restoreTitle")}</span>
                <LibraryBackup
                  key={backupMode}
                  appBackup={appBackup}
                  onBusyChange={setSubviewBusy}
                  prepareFile={appBackup ? async (file) => {
                    setRestoreAppSettings(false);
                    const backup = await readAppBackup(file);
                    setBackupSettings(backup.settings);
                    return backup.library;
                  } : undefined}
                  previewOptions={appBackup && backupSettings && (
                    <>
                      <label className="checkbox-row">
                        <input type="checkbox" checked={restoreAppSettings} disabled={busy} onChange={(event) => setRestoreAppSettings(event.target.checked)} />
                        <span>{t("settings.backup.replaceSettings")}</span>
                      </label>
                      <details className="disclosure">
                        <summary>{t("settings.backup.viewWorkspaces", { count: backupSettings.workspaces.items.length })}</summary>
                        {backupSettings.workspaces.items.map((item) => <p className="hint" key={item.id}>{item.name} · {item.path || t("settings.backup.sharedLocation")}</p>)}
                      </details>
                      <p className="hint">{restoreAppSettings ? t("settings.backup.restoreReplaceHint") : t("settings.backup.restoreKeepHint")}</p>
                    </>
                  )}
                  onImported={async (result) => {
                    let settingsFailed = false;
                    if (appBackup && restoreAppSettings && backupSettings?.githubUpdate) {
                      try {
                        await setGitHubUpdateSettings(backupSettings.githubUpdate);
                        window.dispatchEvent(new Event("skillhub-update-settings-changed"));
                      } catch {
                        settingsFailed = true;
                      }
                    }
                    if (appBackup && restoreAppSettings && backupSettings) {
                      try {
                        await persistReplaceWorkspaces(backupSettings.workspaces.items);
                        writeSelectedWorkspace(backupSettings.workspaces.selected);
                        if (backupSettings.theme) localStorage.setItem("fino-theme", backupSettings.theme);
                        else localStorage.removeItem("fino-theme");
                        localStorage.setItem("skillhub-palette", backupSettings.palette ?? "original");
                        document.documentElement.dataset.palette = backupSettings.palette ?? "original";
                        window.dispatchEvent(new Event("skillhub-settings-restored"));
                      } catch {
                        settingsFailed = true;
                      }
                    }
                    setRestoreAppSettings(false);
                    back();
                    onImported();
                    const stats = t("settings.backup.restoreDone", {
                      added: result.addedCount ?? 0,
                      merged: result.mergedCount ?? 0,
                      skipped: result.skippedCount ?? 0,
                    });
                    operation.setNotice(`${stats}${(result.mergedCount ?? 0) > 0 && result.versions ? mergeSummaryText(result.versions) : ""}${settingsFailed ? t("settings.backup.restorePartialFail") : ""}`);
                  }}
                />
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="settings-menu">
            {preferences.map(([key, Icon, descriptionKey]) => {
              const versionLabel = key === "about" ? formatVersionLabel(appUpdate.info?.version) : "";
              const latestLabel = key === "about" ? formatVersionLabel(appUpdate.update?.latestVersion) : "";
              const hintText = key === "about"
                ? appUpdate.hasVisibleUpdate && latestLabel
                  ? t("settings.about.newVersionHint", { latest: latestLabel, current: versionLabel || "—" })
                  : versionLabel ? t("settings.about.currentVersion", { version: versionLabel }) : t(descriptionKey)
                : t(descriptionKey);

              return (
                <button
                  key={key}
                  type="button"
                  aria-label={t(titleKeys[key])}
                  aria-describedby={`settings-${key}-hint`}
                  autoFocus={returned === key}
                  disabled={busy}
                  onClick={() => {
                    operation.dismiss();
                    setSubview(key);
                  }}
                >
                  <span className="settings-menu-icon-wrap">
                    <Icon className="settings-menu-icon" aria-hidden="true" strokeWidth={1.7} />
                    {key === "about" && appUpdate.hasVisibleUpdate && <span className="update-dot" aria-hidden="true" />}
                  </span>
                  <span>
                    <span>{t(titleKeys[key])}</span>
                    <small id={`settings-${key}-hint`}>{hintText}</small>
                  </span>
                  <ChevronRight className="settings-menu-chevron" size={16} strokeWidth={1.7} aria-hidden="true" />
                </button>
              );
            })}
            {!isDesktop && import.meta.env.DEV && (
              <details className="settings-menu-tools disclosure">
                <summary>{t("settings.devTools")}</summary>
                <Link to="/console" onClick={onClose}>
                  <TerminalSquare className="settings-menu-icon" aria-hidden="true" strokeWidth={1.7} />
                  API Console
                </Link>
                <Link to="/issues" onClick={onClose}>
                  <ListTodo className="settings-menu-icon" aria-hidden="true" strokeWidth={1.7} />
                  Issues
                </Link>
              </details>
            )}
          </div>
      )}
      <OverlayStack>
        <OperationFeedback error={feedbackError} notice={operation.notice} savedPath={operation.savedPath} floating dismiss={dismissFeedback} />
      </OverlayStack>
    </Dialog>
  );
}
