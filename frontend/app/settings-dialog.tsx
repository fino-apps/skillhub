import { ArrowLeft, BarChart3, ChevronRight, Download, Globe, Info, ListTodo, Palette, RefreshCw, TerminalSquare } from "lucide-react";
import { lazy, Suspense, useCallback, useState } from "react";
import { Link } from "react-router-dom";
import type { TranslationKey } from "@/i18n";
import { useI18n } from "@/i18n/context";
import { isDesktop } from "@/lib/config";
import { Loading } from "./loading";
import { Dialog, OperationFeedback, OverlayStack, useSkillOperation } from "./skill-ui";
import { formatVersionLabel, type AppUpdateState } from "./use-app-update";
import type { GitHubLibraryCheck } from "./use-github-library-check";

const AppearanceSettings = lazy(() => import("./appearance-settings").then((m) => ({ default: m.AppearanceSettings })));
const GitHubUpdateSettings = lazy(() => import("./github-update-settings").then((m) => ({ default: m.GitHubUpdateSettings })));
const ProxySettings = lazy(() => import("./proxy-settings").then((m) => ({ default: m.ProxySettings })));
const UsageSettings = lazy(() => import("./usage-settings").then((m) => ({ default: m.UsageSettings })));
const BackupSettings = lazy(() => import("./backup-settings").then((m) => ({ default: m.BackupSettings })));
const AboutSettings = lazy(() => import("./about-settings").then((m) => ({ default: m.AboutSettings })));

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

export default function SettingsDialog({
  appUpdate,
  githubCheck,
  initialSubview = "menu",
  onClose,
  onImported,
}: {
  appUpdate: AppUpdateState;
  githubCheck: GitHubLibraryCheck;
  initialSubview?: Subview;
  onClose: () => void;
  onImported: () => void;
}) {
  const { t } = useI18n();
  const [subview, setSubview] = useState<Subview>(initialSubview);
  const [returned, setReturned] = useState<Exclude<Subview, "menu">>();
  const [subviewBusy, setSubviewBusy] = useState(false);
  const [usageExclusions, setUsageExclusions] = useState(false);
  const operation = useSkillOperation();
  const busy = !!operation.busy || subviewBusy;
  const feedbackError = operation.error || (subview === "updates" ? githubCheck.error : "");
  const backLabel = usageExclusions ? t("settings.backToUsage") : t("settings.back");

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
    if (usageExclusions) {
      setUsageExclusions(false);
    } else if (subview !== "menu") {
      setReturned(subview);
      setSubview("menu");
    }
  }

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
          <Suspense fallback={<p role="status"><Loading>{t("settings.loading")}</Loading></p>}>
            {subview === "appearance" && <AppearanceSettings />}
            {subview === "updates" && <GitHubUpdateSettings check={githubCheck} onBusyChange={setSubviewBusy} onFeedback={showFeedback} />}
            {subview === "proxy" && <ProxySettings onBusyChange={setSubviewBusy} onFeedback={showFeedback} />}
            {subview === "usage" && <UsageSettings onBusyChange={setSubviewBusy} onFeedback={showFeedback} showExclusions={usageExclusions} onShowExclusions={() => setUsageExclusions(true)} />}
            {subview === "about" && <AboutSettings appUpdate={appUpdate} onBusyChange={setSubviewBusy} />}
            {subview === "backup" && (
              <BackupSettings
                defaultMode={initialSubview === "backup" ? "library" : "app"}
                onBusyChange={setSubviewBusy}
                onFeedback={showFeedback}
                onRestored={(notice) => {
                  back();
                  onImported();
                  operation.setNotice(notice);
                }}
              />
            )}
          </Suspense>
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
