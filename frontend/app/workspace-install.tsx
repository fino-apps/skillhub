import { t } from "@/i18n";
import { LibraryBig } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useOutletContext } from "react-router-dom";
import { listUserWorkspaces } from "@/generated/api-client";
import { installWorkspaceSkill, message, localizedSourceName, sourceLabel, type Skill } from "./library-api";
import { Loading } from "./loading";
import { destination, InstalledSkills, SkillCheck, workspaceDisplayName, type Installed } from "./skill-check";
import { CopyButton, Dialog, Failure } from "./skill-ui";
import { localizedGuideTitle, skillGuide, usageExample } from "./skill-guide";
import { ProjectIcon } from "./workspace-icons";
import { findUserPreset, userPresets } from "./workspace-presets";
import { persistCreateWorkspace, workspaceDirectories, workspaceNavigation, type Workspace, type UserWorkspaceResult, type WorkspaceContext } from "./workspace-state";

type InstalledTarget = {
  workspace: Workspace;
  items: Installed[];
};

function targetStatus(items: Installed[]) {
  if (items.every((item) => item.existing)) return t("install.allExisting");
  if (items.some((item) => item.existing)) return t("install.partialExisting");
  return t("install.added");
}

function MultiInstalledSkills({ results, onClose }: {
  results: InstalledTarget[];
  onClose: () => void;
}) {
  const [targetIndex, setTargetIndex] = useState(0);
  const [skillIndex, setSkillIndex] = useState(0);
  const [checking, setChecking] = useState(false);
  const current = results[targetIndex];
  const item = current.items[skillIndex];
  const guide = item.skill && skillGuide(item.skill);
  const assistant = current.workspace.scope === "user" ? findUserPreset(current.workspace)?.id : undefined;
  const example = usageExample(item.name, guide, assistant);
  const allExisting = results.every((entry) => entry.items.every((skill) => skill.existing));
  const title = allExisting ? t("install.allTargets", { count: results.length }) : t("install.addedTargets", { count: results.length });

  if (checking) {
    return (
      <SkillCheck
        workspace={current.workspace}
        item={item}
        onClose={onClose}
        onBack={() => setChecking(false)}
      />
    );
  }

  return (
    <Dialog title={title} compact onClose={onClose}>
      <div className="form-stack">
        <label>{t("install.viewTargets", { count: results.length })}
          <select value={targetIndex} onChange={(event) => setTargetIndex(Number(event.target.value))}>
            {results.map((entry, index) => (
              <option key={entry.workspace.id} value={index}>
                {workspaceDisplayName(entry.workspace)} · {targetStatus(entry.items)}
              </option>
            ))}
          </select>
        </label>
        {current.items.length > 1 && (
          <label>{t("install.chooseSkill", { count: current.items.length })}
            <select value={skillIndex} onChange={(event) => setSkillIndex(Number(event.target.value))}>
              {current.items.map((entry, index) => (
                <option key={entry.path} value={index}>
                  {localizedGuideTitle(entry.skill && skillGuide(entry.skill), entry.name)}{entry.existing ? t("install.already") : ""}
                </option>
              ))}
            </select>
          </label>
        )}
        <p role="status">
          {t(item.existing ? "install.alreadyHere" : "install.installedHere", { name: localizedGuideTitle(guide, item.name) })}
          {destination(current.workspace)}{t("install.try")}
        </p>
        <div className="field-card">{example}</div>
        {guide?.inputHint && <p className="hint">{guide.inputHint}</p>}
        <div className="action-row">
          <span className="hint">{t("install.checkQuestion")}</span>
          <button type="button" className="text-button" onClick={() => setChecking(true)}>{t("install.check")}</button>
        </div>
        <div className="dialog-actions">
          <Link to="/workspace" onClick={onClose}>{t("install.view")}</Link>
          <button type="button" className="secondary" onClick={onClose}>{t("wm.actions.done")}</button>
          <CopyButton value={example} label={t("remaining.copy.example")} variant="primary" />
        </div>
      </div>
    </Dialog>
  );
}

export function WorkspaceInstall({ skill, items, onClose }: {
  skill?: Skill;
  items?: Skill[];
  onClose: () => void;
}) {
  const { state, setState } = useOutletContext<WorkspaceContext>();
  const [selected, setSelected] = useState<string[]>(() => (state.selected ? [state.selected] : []));
  const [projectDirectories, setProjectDirectories] = useState<Record<string, string>>({});
  const [results, setResults] = useState<InstalledTarget[]>([]);
  const [sharedPath, setSharedPath] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const installItems = items ?? (skill?.defaultVersion?.available ? [skill] : []);
  const guide = skill && skillGuide(skill);
  const users = state.items.filter((item) => item.scope === "user");
  const assistants = users.filter((item) => item.id !== "user-agents");
  const projects = state.items.filter((item) => item.scope === "project");
  const home = sharedPath.match(/^(.*)\/\.agents\/skills\/?$/)?.[1];
  const presets: Workspace[] = home ? userPresets
    .filter((preset) => !users.some((item) => item.id === `auto-user-${preset.id}` || findUserPreset(item)?.id === preset.id))
    .map((preset) => ({ id: `auto-user-${preset.id}`, name: preset.name, scope: "user", path: `${home}/${preset.path}` })) : [];
  const allTargets = [...state.items, ...presets];
  const targets = selected
    .map((id) => allTargets.find((item) => item.id === id))
    .filter((item): item is Workspace => Boolean(item));
  const resolvedTargets = targets.map((target) => ({
    target,
    path: target.id === "user-agents" ? sharedPath : projectDirectories[target.id] || target.path || "",
  }));
  const readyTargets = resolvedTargets.filter((entry) => Boolean(entry.path));
  const hasShared = targets.some((target) => target.id === "user-agents");
  const hasMissingPath = targets.length > 0 && readyTargets.length < targets.length;
  const canSubmit = !busy && readyTargets.length > 0 && !hasMissingPath && Boolean(installItems[0]);

  useEffect(() => {
    const controller = new AbortController();
    listUserWorkspaces<{ workspaces?: UserWorkspaceResult[] }>({ sharedOnly: true }, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setSharedPath(result.workspaces?.find((item) => item.id === "user-agents")?.path || ""); })
      .catch((err) => { if (!controller.signal.aborted) setError(message(err)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);

  function toggleTarget(id: string) {
    setSelected((previous) => (
      previous.includes(id)
        ? previous.filter((item) => item !== id)
        : [...previous, id]
    ));
    setError("");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError("");
    setProgress("");
    const total = readyTargets.length * installItems.length;
    let done = 0;
    let activeTargetName = "";
    const completedTargets: InstalledTarget[] = [];
    const syncCompletedTargets = async (selectLast: boolean) => {
      if (completedTargets.length === 0) return;
      if (selectLast) {
        const last = completedTargets[completedTargets.length - 1].workspace;
        workspaceNavigation.workspaceId = last.id;
        workspaceNavigation.directory = last.path;
        workspaceNavigation.scroll = 0;
      }
      const existingIds = new Set(state.items.map((item) => item.id));
      const added = completedTargets
        .map((entry) => entry.workspace)
        .filter((workspace) => !existingIds.has(workspace.id));
      const persisted: Workspace[] = [];
      for (let i = 0; i < added.length; i += 1) {
        try {
          persisted.push(await persistCreateWorkspace(added[i], state.items.length + i));
        } catch {
          // Skip adding unpersisted workspace to avoid UI/storage drift.
        }
      }
      setState((previous) => {
        const currentIds = new Set(previous.items.map((item) => item.id));
        const nextAdded = persisted.filter((workspace) => !currentIds.has(workspace.id));
        const targetId = completedTargets[completedTargets.length - 1].workspace.id;
        const canSelect = selectLast && (currentIds.has(targetId) || nextAdded.some((item) => item.id === targetId));
        return {
          ...previous,
          items: nextAdded.length > 0 ? [...previous.items, ...nextAdded] : previous.items,
          selected: canSelect ? targetId : previous.selected,
        };
      });
    };
    try {
      for (const { target, path } of readyTargets) {
        activeTargetName = workspaceDisplayName(target);
        const installed: Installed[] = [];
        for (const item of installItems) {
          if (total > 1) {
            setProgress(t("install.progress", { done: done + 1, total }));
          }
          installed.push(await installWorkspaceSkill(path, item));
          done += 1;
        }
        completedTargets.push({
          workspace: { ...target, path },
          items: installed,
        });
      }
      await syncCompletedTargets(true);
      setResults(completedTargets);
    } catch (err) {
      await syncCompletedTargets(false);
      const detail = message(err);
      const targetHint = activeTargetName ? t("install.targetFailed", { name: activeTargetName }) : "";
      setError(done > 0 ? t("install.partial", { done, total, detail: `${targetHint}${detail}` }) : `${targetHint}${detail}`);
    } finally {
      setBusy(false);
      setProgress("");
    }
  }

  const first = installItems[0];
  const isBatch = installItems.length > 1;
  const title = isBatch ? t("install.skills", { count: installItems.length }) : localizedGuideTitle(guide, first?.name ?? "");
  if (results.length === 1) {
    return <InstalledSkills workspace={results[0].workspace} items={results[0].items} onClose={onClose} />;
  }
  if (results.length > 1) {
    return <MultiInstalledSkills results={results} onClose={onClose} />;
  }

  function choices(items: Workspace[], label: string) {
    return (
      <div className="preset-grid" role="group" aria-label={label}>
        {items.map((item) => {
          const preset = item.scope === "user" && !item.icon ? findUserPreset(item) : undefined;
          const isSelected = selected.includes(item.id);
          return (
            <button key={item.id} type="button" title={workspaceDisplayName(item)} disabled={busy} aria-pressed={isSelected} onClick={() => toggleTarget(item.id)}>
              {preset ? (
                <img className={"monochrome" in preset ? "workspace-brand-monochrome" : undefined} src={preset.icon} alt="" />
              ) : item.id === "user-agents" && !item.icon ? (
                <LibraryBig size={18} strokeWidth={1.7} aria-hidden="true" />
              ) : (
                <ProjectIcon icon={item.icon} color={item.iconColor} size={18} />
              )}
              <span>{workspaceDisplayName(item)}</span>
            </button>
          );
        })}
      </div>
    );
  }

  const submitLabel = targets.length === 1
    ? t("install.addTo", { name: workspaceDisplayName(targets[0]) })
    : targets.length > 1
      ? t("install.addToCount", { count: targets.length })
      : t("library.actions.addToAssistant");

  return (
    <Dialog title={t("detail.addToAssistant")} compact disableClose={busy} onClose={onClose}>
      <form className="form-stack" onSubmit={(event) => void submit(event)}>
        <div className="field-stack">
          <p>{t("install.where", { name: title || "" })}</p>
          <span className="hint">{skill ? t("install.source", { source: localizedSourceName(sourceLabel(skill)) }) : t("ui.you.can.select.multiple.assistants.or")}</span>
        </div>
        <div className="workspace-install-targets">
          {choices([...assistants, ...users.filter((item) => item.id === "user-agents")], t("ui.my.assistants.and.shared.locations"))}
          {presets.length > 0 && (
            <details className="disclosure" open={!assistants.length || undefined}>
              <summary>{t("ui.other.assistants")}</summary>
              <p className="hint">{t("ui.choose.the.assistants.you.use.from")}</p>
              {choices(presets, t("ui.other.assistants"))}
            </details>
          )}
          <details className="disclosure" open={projects.some((item) => item.id === state.selected) || undefined}>
            <summary>{t("ui.use.only.in.selected.projects")}</summary>
            {projects.length > 0 && choices(projects, t("ui.project.workspace"))}
            {!busy && first && !isBatch && <Link to={`/workspace?add=project&addSkill=${encodeURIComponent(first.id)}`}>{t("nav.addProject")}</Link>}
            {!projects.length && isBatch && <p className="hint">{t("ui.add.a.project.in.the.workspace")}</p>}
          </details>
          {targets.filter((item) => item.scope === "project" && workspaceDirectories(item).length > 1).map((item) => <label key={item.id}>
            {t("install.skillsDirectory", { name: item.name })}
            <select value={projectDirectories[item.id] || item.path} disabled={busy} onChange={(event) => setProjectDirectories((current) => ({ ...current, [item.id]: event.target.value }))}>
              {workspaceDirectories(item).map((dir) => <option key={dir} value={dir}>{dir}</option>)}
            </select>
          </label>)}
        </div>
        {hasShared && <p className="hint">{t("ui.only.assistants.that.support.shared.skills")}</p>}
        {targets.length === 0 ? (
          <p className="hint">{t("ui.select.at.least.one.assistant.or")}</p>
        ) : hasMissingPath ? (
          loading ? <Loading>{t("ui.loading.install.locations")}</Loading> : <p className="hint">{t("ui.some.locations.are.unavailable.deselect.them")}</p>
        ) : (
          <details className="disclosure">
            <summary>{t("ui.install.location.and.version")}</summary>
            <p className="hint">{t("ui.uses.the.library.default.version.and")}</p>
            {readyTargets.length === 1 ? (
              <code>{readyTargets[0].path}</code>
            ) : (
              <div className="field-group">
                {readyTargets.map(({ target, path }) => (
                  <div key={target.id}>
                    <div className="hint">{workspaceDisplayName(target)}</div>
                    <code>{path}</code>
                  </div>
                ))}
              </div>
            )}
          </details>
        )}
        <Failure error={error} />
        <div className="dialog-actions">
          <button type="button" className="secondary" disabled={busy} onClick={onClose}>{t("common.cancel")}</button>
          <button type="submit" disabled={!canSubmit}>{busy ? <Loading>{progress || t("ui.adding")}</Loading> : submitLabel}</button>
        </div>
      </form>
    </Dialog>
  );
}
