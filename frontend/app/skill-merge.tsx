import { useEffect, useState } from "react";
import { mergeSkill, previewSkillMerge } from "@/generated/api-client";
import { fetchAllSkills, message, sourceLabel, type Skill } from "./library-api";
import { Loading } from "./loading";
import { Failure, useSkillOperation } from "./skill-ui";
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
  return `新增 ${summary.addedVersions ?? 0} 个版本，补齐 ${summary.restoredSnapshots ?? 0} 个快照，跳过 ${summary.skippedVersions ?? 0} 个重复版本。`;
}

const changeLabels = {
  add: "加入历史",
  restore: "补齐快照，跳过来源版本",
  skip: "跳过重复版本",
};

export function MergeVersionDetails({ changes }: { changes?: VersionMergeChange[] }) {
  if (!changes?.length) return null;
  const versions = changes.map((item) => ({ id: item.versionId, contentDigest: item.contentDigest }));

  return (
    <details className="merge-version-details" open>
      <summary>版本变动明细（{changes.length}）</summary>
      <ul>
        {changes.map((change, index) => {
          const version = versions[index];
          return (
            <li key={change.versionId}>
              <span>{changeLabels[change.action]} · <code title={version.contentDigest}>{shortVersion(version, versions)}</code></span>
              {change.source && <small>{change.source}</small>}
              {change.notes && <small>版本备注 · {change.notes}</small>}
              {!!change.restoredVersionIds?.length && <small>补齐版本 · {change.restoredVersionIds.map((id) => id.slice(-8)).join("、")}</small>}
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
  const options = (skills: Skill[]) => skills.map((item) => (
    <option key={item.id} value={item.id}>{item.name} · {item.repositoryUrl || item.localPath || sourceLabel(item)} · {item.id.slice(-8)}</option>
  ));

  if (pending) return <p role="status"><Loading>正在读取技能库…</Loading></p>;
  if (loadError) {
    return (
      <div className="form-stack">
        <Failure error={loadError} />
        <div className="dialog-actions">
          <button type="button" className="secondary" onClick={() => setAttempt((value) => value + 1)}>重试</button>
        </div>
      </div>
    );
  }
  if (!targets.length) return <p className="hint">技能库里没有其他 Skill 可以合并。</p>;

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
                throw new Error("Skill 已变化，请重新预览合并。");
              }
              throw error;
            }
          });
        } else {
          void operation.run("preview", async () => setSummary(await previewSkillMerge<VersionMergeSummary>(input)));
        }
      }}
    >
      <label>
        保留的主条目
        <select
          value={targetId}
          required
          disabled={busy}
          onChange={(event) => {
            setTargetId(event.target.value);
            setSummary(undefined);
            operation.dismiss();
          }}
        >
          <option value="">选择要保留的 Skill</option>
          {sameName.length > 0 && <optgroup label="同名 Skill">{options(sameName)}</optgroup>}
          {otherTargets.length > 0 && <optgroup label="其他 Skill">{options(otherTargets)}</optgroup>}
        </select>
      </label>
      {summary && target && (
        <section className="merge-preview">
          <p role="status">{mergeSummaryText(summary)}</p>
          <p className="hint">合并后将移除当前条目「{skill.name}」，保留所选主条目的来源、默认版本和整理信息。</p>
          <MergeVersionDetails changes={summary.changes} />
        </section>
      )}
      <Failure error={operation.error} />
      <div className="dialog-actions">
        {onCancel && <button type="button" className="secondary" disabled={busy} onClick={onCancel}>取消</button>}
        <button type="submit" disabled={!target || busy}>
          {operation.busy === "preview" ? <Loading>正在预览…</Loading>
            : operation.busy === "merge" ? <Loading>正在合并…</Loading>
            : summary ? "确认合并" : "预览合并"}
        </button>
      </div>
    </form>
  );
}
