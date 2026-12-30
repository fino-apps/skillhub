import { t } from "@/i18n";
import { useEffect, useState } from "react";
import { mergeSkill, previewSkillMerge } from "@/generated/api-client";
import { fetchAllSkills, message, type Skill } from "./library-api";
import { Loading } from "./loading";
import { Failure, SkillTargetPicker, useSkillOperation } from "./skill-ui";
import { shortVersion } from "./skill-version";

type VersionMergeChange = {
  versionId: string;
  commitSha?: string;
  contentDigest?: string;
  notes?: string;
  source?: string;
  action: "add" | "restore" | "skip";
  restoredVersionIds?: string[];
};

export type VersionMergeSummary = {
  addedVersions?: number;
  restoredSnapshots?: number;
  skippedVersions?: number;
  revision?: string;
  changes?: VersionMergeChange[];
};

export function mergeSummaryText(summary: VersionMergeSummary) {
  return t("merge.summary", { added: summary.addedVersions ?? 0, restored: summary.restoredSnapshots ?? 0, skipped: summary.skippedVersions ?? 0 });
}

const changeLabels = {
  add: "merge.add",
  restore: "merge.restore",
  skip: "merge.skip",
} as const;

export function MergeVersionDetails({ changes }: { changes?: VersionMergeChange[] }) {
  if (!changes?.length) return null;
  const versions = changes.map((item) => ({ id: item.versionId, contentDigest: item.contentDigest }));

  return (
    <details className="merge-version-details" open>
      <summary>{t("merge.details", { count: changes.length })}</summary>
      <ul>
        {changes.map((change, index) => {
          const version = versions[index];
          return (
            <li key={change.versionId}>
              <span>{t(changeLabels[change.action])} · <code title={version.contentDigest}>{shortVersion(version, versions)}</code></span>
              {change.source && <small>{change.source}</small>}
              {change.notes && <small>{t("merge.notes", { notes: change.notes })}</small>}
              {!!change.restoredVersionIds?.length && <small>{t("merge.restored", { versions: change.restoredVersionIds.map((id) => id.slice(-8)).join(", ") })}</small>}
            </li>
          );
        })}
      </ul>
    </details>
  );
}

export default function SkillMerge({
  skill,
  onMerged,
  onCancel,
  onBusyChange,
}: {
  skill: Skill;
  onMerged: (targetId: string, summary: VersionMergeSummary) => void;
  onCancel?: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const operation = useSkillOperation(0);
  const [targets, setTargets] = useState<Skill[]>([]);
  const [pending, setPending] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [targetId, setTargetId] = useState("");
  const [summary, setSummary] = useState<VersionMergeSummary>();
  const busy = !!operation.busy;

  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);

  useEffect(() => {
    const controller = new AbortController();
    setPending(true);
    setLoadError("");
    void fetchAllSkills(controller.signal).then((skills) => {
      if (!controller.signal.aborted) {
        setTargets(skills.filter(({ id }) => id !== skill.id));
        setPending(false);
      }
    }, (error) => {
      if (!controller.signal.aborted) {
        setLoadError(message(error));
        setPending(false);
      }
    });
    return () => controller.abort();
  }, [attempt, skill.id]);

  const name = skill.name.trim().toLowerCase();
  const matchesName = (target: Skill) => target.name.trim().toLowerCase() === name;
  const sameName = targets.filter(matchesName);
  const otherTargets = targets.filter((target) => !matchesName(target));
  const target = targets.find(({ id }) => id === targetId);
  const orderedTargets = [...sameName, ...otherTargets];

  if (pending) return <p role="status"><Loading>{t("wm.add.loadingLibrary")}</Loading></p>;
  if (loadError) {
    return (
      <div className="form-stack">
        <Failure error={loadError} />
        <div className="dialog-actions">
          <button type="button" className="secondary" onClick={() => setAttempt((value) => value + 1)}>{t("common.retry")}</button>
        </div>
      </div>
    );
  }
  if (!targets.length) return <p className="hint">{t("remaining.there.are.no.other.library.skills")}</p>;

  return (
    <form
      className="form-stack"
      onSubmit={(event) => {
        event.preventDefault();
        if (!target) return;
        const input = { skillId: skill.id, targetSkillId: target.id };
        if (summary?.revision) {
          const revision = summary.revision;
          void operation.run("merge", async () => {
            let stale = false;
            try {
              const result = await mergeSkill<VersionMergeSummary>({ ...input, revision }, {
                onResponseMeta: ({ status }) => { stale = status === 409; },
              });
              onMerged(target.id, result);
            } catch (error) {
              if (stale) {
                setSummary(undefined);
                throw new Error(t("remaining.the.skill.changed.preview.the.merge"));
              }
              throw error;
            }
          });
        } else {
          void operation.run("preview", async () => setSummary(await previewSkillMerge<VersionMergeSummary>(input)));
        }
      }}
    >
      <SkillTargetPicker
        label={t("remaining.primary.entry.to.keep")}
        skills={orderedTargets}
        selectedId={targetId}
        disabled={busy}
        onSelect={(id) => {
          setTargetId(id);
          setSummary(undefined);
          operation.dismiss();
        }}
      />
      {summary && target && (
        <section className="merge-preview">
          <p role="status">{mergeSummaryText(summary)}</p>
          <p className="hint">{t("merge.warning", { name: skill.name })}</p>
          <MergeVersionDetails changes={summary.changes} />
        </section>
      )}
      <Failure error={operation.error} />
      <div className="dialog-actions">
        {onCancel && <button type="button" className="secondary" disabled={busy} onClick={onCancel}>{t("common.cancel")}</button>}
        <button type="submit" disabled={!target || busy}>
          {operation.busy === "preview" ? <Loading>{t("remaining.previewing")}</Loading>
            : operation.busy === "merge" ? <Loading>{t("remaining.merging")}</Loading>
            : summary ? t("remaining.confirm.merge") : t("remaining.preview.merge")}
        </button>
      </div>
    </form>
  );
}
