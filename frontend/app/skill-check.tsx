import { getLocale, t } from "@/i18n";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getWorkspaceLink, getWorkspaceSkill } from "@/generated/api-client";
import { localCandidate, message, type Skill } from "./library-api";
import { Loading } from "./loading";
import { localizedGuideTitle, skillGuide, usageExample, verificationExample } from "./skill-guide";
import { CopyButton, Dialog } from "./skill-ui";
import { useWorkspaceUsage } from "./use-workspace-usage";
import { findUserPreset } from "./workspace-presets";
import { workspaceNavigation, workspaceRecoveryURL, type Workspace } from "./workspace-state";

export type Installed = { name: string; path: string; existing?: boolean; skill?: Skill };
type FileCheck = { name: string; linked?: boolean; skillId?: string; state?: string; problem?: string };

export function workspaceDisplayName(workspace: Workspace) {
  return workspace.id === "user-agents" ? t("workspace.shared") : workspace.name;
}

export function destination(workspace: Workspace) {
  if (workspace.scope === "project") return t("check.projectDest");
  if (workspace.id === "user-agents") return t("check.sharedDest");
  return t("check.assistantDest", { name: workspace.name });
}

export function InstalledSkills({ workspace, items, onClose, inWorkspace = false }: {
  workspace: Workspace;
  items: Installed[];
  onClose: () => void;
  inWorkspace?: boolean;
}) {
  const [index, setIndex] = useState(0);
  const [checking, setChecking] = useState(false);
  const item = items[index];
  const guide = item.skill && skillGuide(item.skill);
  const assistant = workspace.scope === "user" ? findUserPreset(workspace)?.id : undefined;
  const example = usageExample(item.name, guide, assistant);
  const title = items.every((entry) => entry.existing) ? t("check.existing", { name: workspaceDisplayName(workspace) }) : t("check.added", { name: workspaceDisplayName(workspace) });

  if (checking) return <SkillCheck workspace={workspace} item={item} onClose={onClose} onBack={() => setChecking(false)} />;

  return (
    <Dialog title={title} compact onClose={onClose}>
      <div className="form-stack">
        {items.length > 1 && (
          <label>{t("install.chooseSkill", { count: items.length })}
            <select value={index} onChange={(event) => setIndex(Number(event.target.value))}>
              {items.map((entry, i) => <option key={entry.path} value={i}>{localizedGuideTitle(entry.skill && skillGuide(entry.skill), entry.name)}{entry.existing ? t("install.already") : ""}</option>)}
            </select>
          </label>
        )}
        <p role="status">{t(item.existing ? "install.alreadyHere" : "install.installedHere", { name: localizedGuideTitle(guide, item.name) })}{destination(workspace)}{t("install.try")}</p>
        <div className="field-card">{example}</div>
        {guide?.inputHint && <p className="hint">{guide.inputHint}</p>}
        <div className="action-row">
          <span className="hint">{t("install.checkQuestion")}</span>
          <button type="button" className="text-button" onClick={() => setChecking(true)}>{t("install.check")}</button>
        </div>
        <div className="dialog-actions">
          {!inWorkspace && <Link to="/workspace" onClick={onClose}>{t("install.view")}</Link>}
          <button type="button" className="secondary" onClick={onClose}>{t("wm.actions.done")}</button>
          <CopyButton value={example} label={t("remaining.copy.example")} variant="primary" />
        </div>
      </div>
    </Dialog>
  );
}

export function SkillCheck({ workspace, item, onClose, onBack }: {
  workspace: Workspace;
  item: Installed;
  onClose: () => void;
  onBack?: () => void;
}) {
  const directory = localCandidate(workspace.path, item.path);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<FileCheck>();
  const [error, setError] = useState("");
  const { usage, workspacePath } = useWorkspaceUsage(workspace, revision);

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    setError("");
    setResult(undefined);
    void Promise.all([
      getWorkspaceSkill<{ name: string }>({ directory }, options),
      getWorkspaceLink<Omit<FileCheck, "name">>({ directory }, options).catch(() => ({ state: "unknown" })),
    ]).then(([file, link]) => {
      if (controller.signal.aborted) return;
      if (!file.name) setError(t("check.noName"));
      else setResult({ ...link, name: file.name });
    }, (err) => {
      if (!controller.signal.aborted) setError(message(err));
    });
    return () => controller.abort();
  }, [directory, revision]);

  const assistant = workspace.scope === "user" ? findUserPreset(workspace)?.id : undefined;
  const last = result?.linked && result.skillId ? usage?.records.get(result.skillId) : undefined;
  const named = result && usage?.records.get(result.name.trim().toLowerCase());
  const record = (last || named)?.lastUsedAt;
  const usageText = record
    ? t(last ? "check.lastLocation" : "check.lastName", { time: new Date(record * 1000).toLocaleString(getLocale()) })
    : usage ? usage.hint || t("check.noUsage") : t("check.loadingUsage");
  const stats = new URLSearchParams({ workspaceScope: workspace.scope, workspacePath, workspaceLabel: workspace.name });
  const versions = new URLSearchParams({ workspace: workspace.id, path: item.path, root: workspace.path, tab: "versions" });
  const changed = result?.linked && result.state !== "equal";
  const prompt = verificationExample(result?.name || item.name, assistant);

  const history = <Link to={workspaceRecoveryURL(workspace, "history")} onClick={onClose}>{t("check.history")}</Link>;
  const trash = <Link to={workspaceRecoveryURL(workspace, "trash")} onClick={onClose}>{t("check.trash")}</Link>;

  return (
    <Dialog title={t("install.check")} compact onClose={onClose}>
      <div className="form-stack">
        <div className="field-card">
          <div className="field-card-heading">
            <span>{workspaceDisplayName(workspace)} · {item.name}</span>
            <button type="button" className="text-button" disabled={!result && !error} onClick={() => setRevision((n) => n + 1)}>{t("check.recheck")}</button>
          </div>
          <div role="status">
            {error ? t("check.unreadable") : !result ? <Loading>{t("check.checking")}</Loading>
              : result.state === "unknown" ? t("check.unknown")
              : changed ? t("check.changed")
              : result.state === "equal" ? t("check.equal") : t("check.readable")}
          </div>
          {changed && <div>
            <p className="hint">{result.problem || t("check.changedHelp")}</p>
            <Link to={`/workspace/skill?${versions}`} onClick={() => { workspaceNavigation.workspaceId = workspace.id; workspaceNavigation.directory = workspace.path; workspaceNavigation.scroll = 0; onClose(); }}>{t("check.versions")}</Link>
          </div>}
          {error && <>
            <p className="hint">{t("check.errorHelp")}</p>
            <div className="action-row">{trash}{history}</div>
          </>}
          {result && <div className="hint">
            {usageText} · <Link to={`/stats?${stats}`} onClick={onClose}>{t("check.viewUsage")}</Link>
          </div>}
        </div>
        {result && <>
          <div className="field-group">
            <strong>{t("check.confirmHeading")}</strong>
            <p>{t("check.confirmText", { destination: destination(workspace), name: result.name })}</p>
            <p className="hint">{t("check.limit")}</p>
          </div>
          <details className="disclosure">
            <summary>{t("check.notFound")}</summary>
            <div className="field-group">
              <p>{workspace.scope === "project" ? t("check.projectHelp") : workspace.id === "user-agents" ? t("check.sharedHelp") : t("check.userHelp")}</p>
              <p>{t("check.restartHelp")}{history}</p>
            </div>
          </details>
        </>}
        <details className="disclosure">
          <summary>{t("check.installDetails")}</summary>
          <div className="field-group">
            <code style={{ overflowWrap: "anywhere" }}>{directory}</code>
            {error && <p className="error-text">{error}</p>}
            {result && <p>{prompt}</p>}
          </div>
        </details>
        <div className="dialog-actions">
          {onBack && <button className="secondary" type="button" onClick={onBack}>{t("check.back")}</button>}
          {error && !onBack && <button className="secondary" type="button" onClick={onClose}>{t("common.close")}</button>}
          {result && <CopyButton value={prompt} label={t("check.copyPrompt")} variant="primary" />}
        </div>
      </div>
    </Dialog>
  );
}
