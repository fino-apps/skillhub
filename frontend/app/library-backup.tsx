import { t } from "@/i18n";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { commitLibraryImport, exportLibrary, previewDefaultLibraryImport, previewLibraryImport, previewSkillMerge } from "@/generated/api-client";
import { localizedSourceName, sourceNames } from "./library-api";
import { Loading } from "./loading";
import { MergeVersionDetails, mergeSummaryText, type VersionMergeSummary } from "./skill-merge";
import { Failure, useSkillOperation } from "./skill-ui";
import { shortVersion } from "./skill-version";

type MergeEntry = { id: string; name: string; source?: string; versionCount?: number; defaultVersion?: string };
type Candidate = { targetSkillId: string; summary?: VersionMergeSummary };
type ImportItem = { skill: MergeEntry; candidates?: Candidate[]; exactTargetId?: string };
type BackupPreview = { uploadId: string; items?: ImportItem[]; targets?: MergeEntry[] };
type Choice = { action: string; targetSkillId?: string };
type UnresolvedReason = "action" | "target" | "estimate";
type BackupResult = { addedCount?: number; mergedCount?: number; skippedCount?: number; versions?: VersionMergeSummary };

export async function downloadLibraryBackup() {
  const archive = await exportLibrary();
  const url = URL.createObjectURL(archive);
  const link = document.createElement("a");
  link.href = url;
  link.download = `skillhub-backup-${new Date().toISOString().slice(0, 10)}.zip`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function entryDetails(entry: MergeEntry) {
  return [
    localizedSourceName(sourceNames[entry.source ?? ""] || entry.source || t("remaining.source.not.recorded")),
    t("backup.versions", { count: entry.versionCount ?? 0 }),
    entry.defaultVersion ? t("backup.default", { version: shortVersion({ id: entry.id, contentDigest: entry.defaultVersion }) }) : t("remaining.default.version.digest.unavailable"),
  ].join(" · ");
}

function isIdenticalMatch(item: ImportItem) {
  if (!item.exactTargetId) return false;
  const summary = item.candidates?.find(({ targetSkillId }) => targetSkillId === item.exactTargetId)?.summary;
  return !!summary && (summary.addedVersions ?? 0) === 0 && (summary.restoredSnapshots ?? 0) === 0;
}

function defaultChoice(item: ImportItem): Choice {
  if (isIdenticalMatch(item)) return { action: "skip" };
  if (item.exactTargetId) return { action: "merge", targetSkillId: item.exactTargetId };
  return { action: item.candidates?.length ? "" : "add" };
}

export default function LibraryBackup({
  onImported,
  prepareFile,
  previewOptions,
  appBackup = false,
  defaultImport = false,
  onBusyChange,
}: {
  onImported: (result: BackupResult) => void | Promise<void>;
  previewOptions?: ReactNode;
  prepareFile?: (file: File) => Promise<File>;
  appBackup?: boolean;
  defaultImport?: boolean;
  onBusyChange?: (busy: boolean) => void;
}) {
  const operation = useSkillOperation(0);
  const [preview, setPreview] = useState<BackupPreview>();
  const [usingDefault, setUsingDefault] = useState(defaultImport);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [estimates, setEstimates] = useState<Record<string, VersionMergeSummary>>({});
  const itemRefs = useRef<Record<string, HTMLFieldSetElement | null>>({});
  const newItemsDetailsRef = useRef<HTMLDetailsElement | null>(null);
  const busy = !!operation.busy;

  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);

  useEffect(() => {
    if (!defaultImport || preview) return;
    let active = true;
    void operation.run("preview", async () => {
      const result = await previewDefaultLibraryImport<BackupPreview>({});
      if (active) setPreview(result);
    });
    return () => { active = false; };
  }, [defaultImport]);

  if (!preview) {
    if (defaultImport) {
      return (
        <div className="form-stack">
          <p className="hint">{t("remaining.loading.the.built.in.library.preview")}</p>
          {busy && <Loading>{t("remaining.loading.built.in.library")}</Loading>}
          <Failure error={operation.error} />
          {operation.error && (
            <div className="dialog-actions">
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => void operation.run("preview", async () => setPreview(await previewDefaultLibraryImport<BackupPreview>({})))}
              >
                {t("common.retry")}
              </button>
            </div>
          )}
        </div>
      );
    }

    return (
      <form
        className="form-stack"
        onSubmit={(event) => {
          event.preventDefault();
          const file = new FormData(event.currentTarget).get("backup");
          void operation.run("preview", async () => {
            if (!(file instanceof File) || !file.size) throw new Error(t("remaining.select.a.nonempty.backup.zip"));
            if (file.size > 256 * 1024 * 1024) throw new Error(t("remaining.backup.exceeds.256.mib"));
            setPreview(await previewLibraryImport<BackupPreview>({ file: prepareFile ? await prepareFile(file) : file }));
          });
        }}
      >
        <p className="hint">
          {appBackup
            ? t("remaining.select.an.application.backup.zip.check")
            : t("remaining.select.a.zip.exported.by.skillhub")}
        </p>
        <label>
          {appBackup ? t("remaining.application.backup.zip") : t("remaining.library.backup.zip")}
          <input type="file" name="backup" accept=".zip,application/zip" required disabled={busy} />
        </label>
        <Failure error={operation.error} />
        <div className="dialog-actions">
          {!appBackup && (
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => void operation.run("default-preview", async () => {
                setUsingDefault(true);
                setPreview(await previewDefaultLibraryImport<BackupPreview>({}));
              })}
            >
              {operation.busy === "default-preview" ? <Loading>{t("remaining.loading.built.in.library")}</Loading> : t("library.dialog.defaultTitle")}
            </button>
          )}
          <button type="submit" disabled={busy}>{operation.busy === "preview" ? <Loading>{t("remaining.reading.backup")}</Loading> : t("remaining.preview.restore")}</button>
        </div>
      </form>
    );
  }

  const items = preview.items ?? [];
  const targets = preview.targets ?? [];
  const identicalItems = items.filter(isIdenticalMatch);
  const duplicates = items.filter((item) => item.candidates?.length && !isIdenticalMatch(item));
  const newItems = items.filter((item) => !item.candidates?.length);
  const selection = (item: ImportItem) => choices[item.skill.id] ?? defaultChoice(item);
  const estimateKey = (skillId: string, targetId: string) => `${skillId}/${targetId}`;
  const estimateFor = (item: ImportItem, targetId: string) =>
    estimates[estimateKey(item.skill.id, targetId)]
    ?? item.candidates?.find(({ targetSkillId }) => targetSkillId === targetId)?.summary;
  const unresolvedReason = (item: ImportItem): UnresolvedReason | undefined => {
    const choice = selection(item);
    if (!choice.action) return "action";
    if (choice.action === "merge") {
      if (!choice.targetSkillId) return "target";
      if (!estimateFor(item, choice.targetSkillId)) return "estimate";
    }
    return undefined;
  };
  const duplicateIds = new Set(duplicates.map((item) => item.skill.id));
  const unresolvedItems = [...duplicates, ...newItems, ...identicalItems].flatMap((item) => {
    const reason = unresolvedReason(item);
    return reason ? [{ item, reason, inOtherGroup: !duplicateIds.has(item.skill.id) }] : [];
  });
  const unresolved = unresolvedItems.length;
  const hasActionableChanges = items.some((item) => selection(item).action !== "skip");

  function focusUnresolvedItem(entry: { item: ImportItem; reason: UnresolvedReason; inOtherGroup: boolean }) {
    if (entry.inOtherGroup && newItemsDetailsRef.current && !newItemsDetailsRef.current.open) {
      newItemsDetailsRef.current.open = true;
    }
    window.requestAnimationFrame(() => {
      const fieldset = itemRefs.current[entry.item.skill.id];
      if (!fieldset) return;
      fieldset.scrollIntoView({ behavior: "smooth", block: "center" });
      const selector = entry.reason === "action"
        ? 'select[data-field="action"]'
        : entry.reason === "target"
          ? 'select[data-field="target"]'
          : 'button[data-field="estimate"]';
      fieldset.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
    });
  }

  function setChoice(id: string, choice: Choice) {
    setChoices((current) => ({ ...current, [id]: choice }));
  }

  function estimateMerge(item: ImportItem, targetId: string) {
    if (!targetId || estimates[estimateKey(item.skill.id, targetId)] || !preview) return;
    const skillId = item.skill.id;
    void operation.run("estimate", async () => {
      const summary = await previewSkillMerge<VersionMergeSummary>({ skillId, targetSkillId: targetId, backupUploadId: preview.uploadId });
      setEstimates((current) => ({ ...current, [estimateKey(skillId, targetId)]: summary }));
    });
  }

  function itemOptions(item: ImportItem) {
    const { skill, candidates = [] } = item;
    const choice = selection(item);
    const similar = new Set(candidates.map(({ targetSkillId }) => targetSkillId));
    const selected = targets.find(({ id }) => id === choice.targetSkillId);
    const estimate = selected && estimateFor(item, selected.id);
    const detailsLoaded = selected && !!estimates[estimateKey(skill.id, selected.id)];
    const options = (entries: MergeEntry[]) => entries.map((entry) => (
      <option key={entry.id} value={entry.id}>{entry.name} · {entryDetails(entry)} · {entry.id.slice(-8)}</option>
    ));

    const reason = unresolvedReason(item);

    return (
      <fieldset
        key={skill.id}
        ref={(node) => { itemRefs.current[skill.id] = node; }}
        className="backup-import-item"
        data-unresolved={reason ? "true" : undefined}
        disabled={busy}
      >
        <legend>{skill.name}</legend>
        <div className="backup-import-item-body">
          <p className="hint">{entryDetails(skill)}</p>
          <label>
            {t("remaining.action")}
            <select data-field="action" value={choice.action} onChange={(event) => {
              const action = event.target.value;
              setChoice(skill.id, {
                action,
                targetSkillId: action === "merge" && candidates.length === 1 ? candidates[0].targetSkillId : undefined,
              });
            }}>
              <option value="" disabled>{t("remaining.select.an.action")}</option>
              <option value="add">{t("remaining.save.as.a.new.skill")}</option>
              {targets.length > 0 && <option value="merge">{t("remaining.merge.into.existing.skill")}</option>}
              <option value="skip">{t("global.status.skip")}</option>
            </select>
          </label>
          {choice.action === "merge" && (
            <label>
              {t("remaining.primary.entry.to.keep")}
              <select data-field="target" value={choice.targetSkillId ?? ""} onChange={(event) => {
                const targetId = event.target.value;
                setChoice(skill.id, { action: "merge", targetSkillId: targetId });
                if (!estimateFor(item, targetId)) estimateMerge(item, targetId);
              }}>
                <option value="">{t("remaining.select.a.skill.to.keep")}</option>
                {candidates.length > 0 && <optgroup label={t("remaining.possible.duplicates")}>{options(targets.filter(({ id }) => similar.has(id)))}</optgroup>}
                {similar.size < targets.length && <optgroup label={t("remaining.other.skills2")}>{options(targets.filter(({ id }) => !similar.has(id)))}</optgroup>}
              </select>
            </label>
          )}
          {selected && <p className="hint">{entryDetails(selected)}</p>}
          {estimate && <p className="hint">{t("backup.estimate", { summary: mergeSummaryText(estimate) })}</p>}
          {selected && !detailsLoaded && !!skill.versionCount && (
            <div>
              <button type="button" data-field="estimate" className="secondary" onClick={() => estimateMerge(item, selected.id)}>
                {busy ? <Loading>{t("remaining.calculating")}</Loading> : t("remaining.view.version.details")}
              </button>
            </div>
          )}
          <MergeVersionDetails changes={estimate?.changes} />
        </div>
      </fieldset>
    );
  }

  return (
    <form
      className="form-stack"
      onSubmit={(event) => {
        event.preventDefault();
        if (unresolved || (!items.length && !appBackup)) return;
        const decisions = items.flatMap((item) => {
          if (!item.candidates?.length && !choices[item.skill.id]) return [];
          return [{ skillId: item.skill.id, ...selection(item) }];
        });
        void operation.run("import", async () => {
          await onImported(await commitLibraryImport<BackupResult>({ uploadId: preview.uploadId, choices: decisions }));
        });
      }}
    >
      {!usingDefault && (
        <div className="field-stack">
          <strong>{t("backup.previewCount", { count: items.length })}</strong>
          <p className="hint">
            {["add", "merge", "skip"].map((action, index) => `${[t("remaining.add"), t("backup.merge"), t("global.status.skip")][index]} ${items.filter((item) => selection(item).action === action).length}`).join(" · ")}
            {unresolved > 0 && ` · ${t("backup.pending", { count: unresolved })}`}
          </p>
          {previewOptions}
        </div>
      )}
      {!items.length && <p>{t("remaining.the.backup.contains.no.skills")}</p>}
      {items.length > 0 && usingDefault && (
        <p className="hint">
          {hasActionableChanges
            ? t("backup.summary", { total: items.length, added: newItems.length, duplicates: duplicates.length ? t("backup.duplicatesSuffix", { count: duplicates.length }) : "", identical: identicalItems.length ? t("backup.identicalSuffix", { count: identicalItems.length }) : "" })
            : t("backup.allIncluded", { count: items.length })}
        </p>
      )}
      {duplicates.length > 0 && (
        <section className="backup-import-list" aria-label={t("remaining.potential.duplicate.skills")}>
          <h3>{t("backup.duplicates", { count: duplicates.length })}</h3>
          <p className="hint">{t("remaining.merging.adds.version.history.and.preserves")}</p>
          {duplicates.map(itemOptions)}
        </section>
      )}
      {newItems.length > 0 && (
        <details ref={newItemsDetailsRef} className="backup-import-list">
          <summary>{usingDefault ? t("backup.builtinNew", { count: newItems.length }) : t("backup.otherEntries", { count: newItems.length })}</summary>
          <p className="hint">{t("remaining.saved.as.a.new.skill.by")}</p>
          {newItems.map(itemOptions)}
        </details>
      )}
      {identicalItems.length > 0 && (
        <details className="backup-import-list">
          <summary>{t("backup.identical", { count: identicalItems.length })}</summary>
          <p className="hint">{t("remaining.identical.local.versions.are.skipped.by")}</p>
          {identicalItems.map(itemOptions)}
        </details>
      )}
      {unresolvedItems.length > 0 && (
        <section className="backup-import-unresolved" aria-label={t("remaining.items.requiring.action")}>
          <div className="backup-import-unresolved-header">
            <span role="status">{t("backup.unresolved", { count: unresolvedItems.length })}</span>
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => focusUnresolvedItem(unresolvedItems[0])}
            >
              {t("remaining.go.to.next.item")}
            </button>
          </div>
          <ul className="backup-import-unresolved-list">
            {unresolvedItems.map((entry) => (
              <li key={entry.item.skill.id}>
                <button
                  type="button"
                  className="text-button backup-import-unresolved-link"
                  disabled={busy}
                  onClick={() => focusUnresolvedItem(entry)}
                >
                  <span className="backup-import-unresolved-name">{entry.item.skill.name}</span>
                  <span className="backup-import-unresolved-reason">
                    {entry.reason === "action"
                      ? t("remaining.select.an.action2")
                      : entry.reason === "target"
                        ? t("remaining.select.the.primary.entry.to.keep")
                        : t("remaining.load.the.merge.preview")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <Failure error={operation.error} />
      <div className="dialog-actions">
        {!defaultImport && (
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => {
              setPreview(undefined);
              setUsingDefault(false);
              setChoices({});
              setEstimates({});
              operation.dismiss();
            }}
          >
            {usingDefault ? t("content.back") : t("remaining.choose.another.backup")}
          </button>
        )}
        <button type="submit" disabled={busy || !!unresolved || (!items.length && !appBackup) || (usingDefault && !hasActionableChanges)}>
          {busy ? <Loading>{t("ui.importing")}</Loading> : usingDefault ? t("remaining.confirm.import") : t("remaining.confirm.restore")}
        </button>
      </div>
    </form>
  );
}
