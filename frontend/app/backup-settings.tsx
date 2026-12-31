import { useEffect, useState } from "react";
import { setGitHubUpdateSettings } from "@/generated/api-client";
import { useI18n } from "@/i18n/context";
import { downloadAppBackup, readAppBackup, type AppSettings } from "./app-backup";
import LibraryBackup, { downloadLibraryBackup } from "./library-backup";
import { Loading } from "./loading";
import { mergeSummaryText } from "./skill-merge";
import { SegmentedControl, useSkillOperation } from "./skill-ui";
import { persistReplaceWorkspaces, writeSelectedWorkspace } from "./workspace-state";

export function BackupSettings({
  defaultMode = "app",
  onBusyChange,
  onFeedback,
  onRestored,
}: {
  defaultMode?: "library" | "app";
  onBusyChange?: (busy: boolean) => void;
  onFeedback?: (feedback: { error?: string; notice?: string }) => void;
  onRestored: (notice: string) => void;
}) {
  const { t } = useI18n();
  const [backupMode, setBackupMode] = useState<"library" | "app">(defaultMode);
  const [backupSettings, setBackupSettings] = useState<AppSettings>();
  const [restoreAppSettings, setRestoreAppSettings] = useState(false);
  const [subBusy, setSubBusy] = useState(false);
  const operation = useSkillOperation();
  const appBackup = backupMode === "app";
  const busy = !!operation.busy || subBusy;

  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);

  useEffect(() => {
    if (operation.error || operation.notice) {
      onFeedback?.({ error: operation.error, notice: operation.notice });
      operation.dismiss();
    }
  }, [onFeedback, operation.dismiss, operation.error, operation.notice]);

  return (
    <>
      <SegmentedControl
        label={t("settings.backup.scope")}
        value={backupMode}
        disabled={busy}
        items={[
          { value: "library", label: t("settings.backup.scopeLibrary") },
          { value: "app", label: t("settings.backup.scopeApp") },
        ]}
        onChange={(mode) => {
          onFeedback?.({});
          setBackupMode(mode);
          setBackupSettings(undefined);
          setRestoreAppSettings(false);
        }}
      />
      <div className="settings-section">
        <div className="settings-section-row">
          <span className="settings-section-title">{appBackup ? t("settings.backup.appTitle") : t("settings.backup.libraryTitle")}</span>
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
        <p className="hint">{appBackup ? t("settings.backup.appHint") : t("settings.backup.libraryHint")}</p>
        <p className="hint">{t("settings.backup.excludeHint")}</p>
      </div>
      <div className="settings-section">
        <span className="settings-section-title">{t("settings.backup.restoreTitle")}</span>
        <LibraryBackup
          key={backupMode}
          appBackup={appBackup}
          onBusyChange={setSubBusy}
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
            const stats = t("settings.backup.restoreDone", {
              added: result.addedCount ?? 0,
              merged: result.mergedCount ?? 0,
              skipped: result.skippedCount ?? 0,
            });
            onRestored(`${stats}${(result.mergedCount ?? 0) > 0 && result.versions ? mergeSummaryText(result.versions) : ""}${settingsFailed ? t("settings.backup.restorePartialFail") : ""}`);
          }}
        />
      </div>
    </>
  );
}
