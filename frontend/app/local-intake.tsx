import { t } from "@/i18n";
import { FileArchive, FolderPlus } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { commitUpload } from "@/generated/api-client";
import { fetchAllSkills, fetchAllVersions, isWebURL, message, sourceLabel, sourceNames, stageZip, tagsFrom, type Candidate, type ImportResult, type Skill } from "./library-api";
import { applyTagSuggestion, toggleTagText, trailingTagQuery } from "./library-filter";
import { Loading } from "./loading";
import { CategorySuggestions, TagSuggestions } from "./skill-metadata";
import { ignoredSkillDirs, ignoredSkillFiles } from "./skill-ignore";
import { Failure } from "./skill-ui";
import { versionLabel } from "./skill-version";

const importLimit = 100;

export function CandidatePicker({
  items,
  selected,
  onChange,
  disabled,
  single,
  showPath,
  detail,
}: {
  items: Candidate[];
  selected: string[];
  onChange: (selection: string[]) => void;
  disabled?: boolean;
  single?: boolean;
  showPath?: boolean;
  detail?: (item: Candidate) => ReactNode;
}) {
  const group = useId();
  const selectAllRef = useRef<HTMLInputElement>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const available = items.filter((item) => !item.problem);
  const limitCount = Math.min(available.length, importLimit);
  const allSelected = available.length > 0 && selected.length === limitCount;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = selected.length > 0 && !allSelected;
    }
  }, [selected.length, allSelected]);

  return (
    <fieldset className="candidate-picker">
      <legend className="sr-only">{t("intake.select.skills.to.save")}</legend>
      {!single && items.length > 1 && (
        <label className="checkbox-row candidate-selection">
          <input
            ref={selectAllRef}
            type="checkbox"
            checked={allSelected}
            disabled={disabled || !available.length}
            aria-label={available.length > importLimit ? t("intake.selectFirst", { count: importLimit }) : t("settings.usage.selectAll")}
            onChange={() => onChange(allSelected ? [] : available.slice(0, importLimit).map(({ path }) => path ?? ""))}
          />
          <span role="status">
            {t("intake.selectSummary", { selected: selected.length, total: available.length, limit: available.length > importLimit ? t("intake.selectLimit") : "" })}
          </span>
        </label>
      )}
      <ul className="candidate-list">
        {items.map((item) => {
          const path = item.path ?? "";
          const checked = selected.includes(path);
          const description = item.problem || item.description || "";
          const isExpanded = !!expanded[path];
          const canExpand = !item.problem && (description.length > 48 || description.includes("\n"));
          return (
            <li key={path}>
              <div className="candidate-item-row">
                <label className="checkbox-row">
                  <input
                    type={single ? "radio" : "checkbox"}
                    name={group}
                    checked={checked}
                    disabled={disabled || !!item.problem || (!checked && selected.length >= importLimit)}
                    onChange={() => onChange(single ? [path] : checked ? selected.filter((value) => value !== path) : [...selected, path])}
                  />
                  <span className="candidate-item-content">
                    <span className="candidate-item-header">
                      <strong>{item.name}</strong>
                      {(showPath || item.problem) && <small>{path || t("intake.repository.root")}</small>}
                    </span>
                    {description && (
                      <span
                        className={`candidate-description${!item.problem && !isExpanded ? " is-clamped" : ""}`}
                        title={!item.problem && !isExpanded ? description : undefined}
                      >
                        {description}
                      </span>
                    )}
                  </span>
                </label>
                {canExpand && (
                  <button
                    type="button"
                    className="text-button candidate-description-toggle"
                    aria-expanded={isExpanded}
                    onClick={() => setExpanded((current) => ({ ...current, [path]: !current[path] }))}
                  >
                    {isExpanded ? t("intake.collapse") : t("intake.expand")}
                  </button>
                )}
              </div>
              {item.securityFindings && item.securityFindings.length > 0 && (
                <SecurityFindingsNotice findings={item.securityFindings} />
              )}
              {checked && detail?.(item)}
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}

export function ImportFeedback({ result }: { result: ImportResult | null }) {
  if (!result) return null;
  return (
    <div className="import-feedback">
      <p role="status">
        {t("intake.result", { added: result.addedCount ?? 0, existing: result.existingCount ?? 0, failed: result.failures?.length ? t("intake.failedSuffix", { count: result.failures.length }) : "" })}
      </p>
      {result.failures && result.failures.length > 0 && (
        <ul>
          {result.failures.map((failure) => (
            <li key={failure.path}>{failure.path} · {failure.message}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ImportMetadataFields({
  categories,
  existingTags,
  defaultSource,
  initialSource,
  defaultUrl,
  disabled,
  initiallyOpen = false,
}: {
  categories: string[];
  existingTags: string[];
  defaultSource: string;
  initialSource?: string;
  defaultUrl?: string;
  disabled: boolean;
  initiallyOpen?: boolean;
}) {
  const hintId = useId();
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const [summary, setSummary] = useState("");
  const [open, setOpen] = useState(initiallyOpen);
  const [categoryText, setCategoryText] = useState("");
  const [tagsText, setTagsText] = useState("");

  function refreshSummary(nextCategory = categoryText, nextTags = tagsText) {
    const form = detailsRef.current?.closest("form");
    const values = form ? importMetadataValues(form) : { purpose: "", upstreamName: "", upstreamUrl: "", notes: "" };
    const category = nextCategory.trim();
    const tags = tagsFrom(nextTags);
    const classification = [category, tags.length ? t("intake.tagCount", { count: tags.length }) : ""].filter(Boolean).join(" · ");
    setSummary(classification || (values.purpose || values.upstreamName || values.upstreamUrl || values.notes ? t("intake.completed") : ""));
  }

  return (
    <details
      ref={detailsRef}
      className="disclosure file-import-metadata"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      onChange={() => refreshSummary()}
    >
      <summary>{t("intake.organization.details")}{summary ? <span title={summary}>{summary}</span> : t("ghUpdate.refOptional")}</summary>
      <fieldset className="field-group" disabled={disabled} aria-describedby={hintId}>
        <legend className="sr-only">{t("intake.organization.details")}</legend>
        <span className="hint" id={hintId}>{t("intake.these.details.apply.to.skills.saved")}</span>
        <label>{t("intake.purpose")}<input name="purpose" placeholder={t("intake.for.example.turn.meeting.notes.into")} maxLength={240} /></label>
        <label>{t("intake.source.name")}<input name="upstreamName" maxLength={120} placeholder={defaultSource} defaultValue={initialSource} /></label>
        <label>{t("intake.source.url")}<input name="upstreamUrl" type="url" maxLength={2048} defaultValue={defaultUrl} /></label>
        <label>{t("library.table.colCategory")}<input name="category" value={categoryText} onChange={(event) => setCategoryText(event.target.value)} placeholder={t("intake.choose.a.category.below.or.enter")} maxLength={128} /></label>
        <CategorySuggestions
          categories={categories}
          value={categoryText}
          disabled={disabled}
          onSelect={(next) => {
            setCategoryText(next);
            refreshSummary(next, tagsText);
          }}
        />
        <label>
          {t("library.filter.tag")}
          <input
            name="tags"
            value={tagsText}
            onChange={(event) => setTagsText(event.target.value)}
            placeholder={t("intake.enter.or.select.tags.separated.by")}
          />
        </label>
        <TagSuggestions
          tags={existingTags}
          selected={tagsFrom(tagsText)}
          query={trailingTagQuery(tagsText)}
          preferredCategory={categoryText.trim()}
          disabled={disabled}
          onToggle={(tag, replaceTrailing) => {
            setTagsText((current) => {
              const next = replaceTrailing ? applyTagSuggestion(current, tag) : toggleTagText(current, tag);
              refreshSummary(categoryText, next);
              return next;
            });
          }}
        />
        <label>{t("detail.notes")}<textarea name="notes" rows={3} maxLength={4096} /></label>
      </fieldset>
    </details>
  );
}

function importMetadataValues(form: HTMLFormElement) {
  const values = new FormData(form);
  return {
    category: String(values.get("category") ?? "").trim(),
    tags: tagsFrom(String(values.get("tags") ?? "")),
    purpose: String(values.get("purpose") ?? "").trim(),
    upstreamName: String(values.get("upstreamName") ?? "").trim(),
    upstreamUrl: String(values.get("upstreamUrl") ?? "").trim(),
    notes: String(values.get("notes") ?? ""),
  };
}

export function readImportMetadata(form: HTMLFormElement) {
  const metadata = importMetadataValues(form);
  const { tags, upstreamUrl } = metadata;
  let error = "";
  if (tags.length > 100 || tags.some((tag) => [...tag].length > 128)) {
    error = t("intake.enter.up.to.100.tags.each");
  } else if (upstreamUrl && !isWebURL(upstreamUrl)) {
    error = t("intake.enter.a.source.url.starting.with");
  }
  if (error) {
    const details = form.querySelector<HTMLDetailsElement>(".file-import-metadata");
    if (details) details.open = true;
    throw new Error(error);
  }
  return metadata;
}

function directoryInput(input: HTMLInputElement | null) {
  input?.setAttribute("webkitdirectory", "");
}

function severityLabel(severity: string) {
  if (severity === "high") return t("intake.high");
  if (severity === "medium") return t("intake.medium");
  return t("intake.low");
}

function SecurityFindingsNotice({ findings }: { findings?: Candidate["securityFindings"] }) {
  if (!findings?.length) return null;
  const high = findings.filter((item) => item.severity === "high").length;
  const medium = findings.filter((item) => item.severity === "medium").length;
  const label = high ? t("intake.highRisk", { count: high }) : medium ? t("intake.mediumRisk", { count: medium }) : t("intake.risks", { count: findings.length });
  return (
    <details className="disclosure">
      <summary>{t("intake.riskSummary", { label, count: findings.length })}</summary>
      <ul>
        {findings.map((finding, index) => (
          <li key={`${finding.rule}-${finding.path}-${finding.line}-${index}`}>
            <strong>[{severityLabel(finding.severity)}]</strong> {finding.summary} · <code>{finding.path}:{finding.line}</code>
            {finding.excerpt && <div className="hint"><code>{finding.excerpt}</code></div>}
          </li>
        ))}
      </ul>
    </details>
  );
}

async function archiveDirectory(files: FileList) {
  const entries = Array.from(files).filter((file) => {
    const parts = file.webkitRelativePath.split("/").slice(1);
    const fileName = parts[parts.length - 1] ?? "";
    if (ignoredSkillFiles.has(fileName)) return false;
    return !parts.slice(0, -1).some((part) => ignoredSkillDirs.has(part)) && parts[0] !== ".git";
  });
  if (!entries.some((file) => file.name === "SKILL.md")) {
    throw new Error(t("intake.no.skill.md.found.in.the"));
  }
  const sizeLimit = 64 * 1024 * 1024;
  if (entries.length > 10000 || entries.reduce((total, file) => total + file.size, 0) > sizeLimit) {
    throw new Error(t("intake.the.selected.directory.may.contain.at"));
  }

  const { zip } = await import("fflate");
  const contents = Object.fromEntries(await Promise.all(entries.map(async (file) => (
    [file.webkitRelativePath, new Uint8Array(await file.arrayBuffer())] as const
  ))));
  const archive = await new Promise<Uint8Array>((resolve, reject) => {
    zip(contents, (error, data) => error ? reject(error) : resolve(data));
  });
  if (archive.byteLength > sizeLimit) {
    throw new Error(t("intake.the.archive.exceeds.64.mib.choose"));
  }
  const root = entries[0].webkitRelativePath.split("/")[0];
  return new File([archive], `${root}.zip`, { type: "application/zip" });
}

export function DefaultVersionOption({ checked, onChange, disabled }: {
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="field-stack">
      <label className="checkbox-row">
        <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
        <span>{t("remaining.also.set.the.new.version.as")}</span>
      </label>
      <p className="hint">{t("intake.future.installations.and.exports.use.the")}</p>
    </div>
  );
}

export function UploadIntake({
  skillId,
  defaultMissing = false,
  categories = [],
  existingTags = [],
  onComplete,
  onBusyChange,
}: {
  skillId?: string;
  defaultMissing?: boolean;
  categories?: string[];
  existingTags?: string[];
  onComplete: (result: ImportResult, pending: boolean, madeDefault: boolean) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const zipInput = useRef<HTMLInputElement>(null);
  const [directory, setDirectory] = useState(true);
  const [sourceName, setSourceName] = useState("");
  const [choosing, setChoosing] = useState(true);
  const [uploadId, setUploadId] = useState("");
  const [items, setItems] = useState<Candidate[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<ImportResult | null>(null);
  const [existingSkills, setExistingSkills] = useState<Skill[]>([]);
  const [targets, setTargets] = useState<Record<string, string>>({});
  const [digests, setDigests] = useState<Record<string, string[]>>({});
  const [makeDefault, setMakeDefault] = useState(defaultMissing);

  async function read(input: HTMLInputElement, isDirectory: boolean) {
    const files = input.files;
    if (!files?.length) return;
    setDirectory(isDirectory);
    setSourceName(isDirectory ? files[0].webkitRelativePath.split("/")[0] : files[0].name);
    setBusy(true);
    onBusyChange?.(true);
    setError("");
    setResult(null);
    setItems([]);
    setUploadId("");
    setTargets({});
    try {
      const file = isDirectory ? await archiveDirectory(files) : files[0];
      const reply = await stageZip(file);
      const skills = skillId ? [] : await fetchAllSkills(undefined, true);
      const candidates = reply.skills ?? [];
      const matches = skills.filter((skill) => candidates.some((item) => skill.name.trim().toLocaleLowerCase() === item.name.trim().toLocaleLowerCase()));
      const versionIds = skillId ? [skillId] : matches.map((skill) => skill.id);
      const versions = await Promise.all(versionIds.map(async (id) => [
        id,
        (await fetchAllVersions(id)).flatMap((version) => version.contentDigest ? [version.contentDigest] : []),
      ] as const));
      const existingDigests = Object.fromEntries(versions);
      const checkedCandidates = skillId
        ? candidates.map((item) => item.contentDigest && existingDigests[skillId]?.includes(item.contentDigest)
          ? { ...item, problem: t("intake.identical.content.already.exists.no.import") }
          : item)
        : candidates;
      setDigests(existingDigests);
      setExistingSkills(skills);
      setChoosing(!checkedCandidates.length);
      setUploadId(reply.uploadId);
      setItems(checkedCandidates);
      setSelected(checkedCandidates.filter((item) => !item.problem).slice(0, skillId ? 1 : importLimit).map((item) => item.path ?? ""));
    } catch (err) {
      setError(message(err));
      setSourceName("");
    } finally {
      input.value = "";
      setBusy(false);
      onBusyChange?.(false);
    }
  }

  async function commit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !uploadId || !selected.length) return;
    const form = event.currentTarget;
    setBusy(true);
    onBusyChange?.(true);
    setError("");
    try {
      const metadata = skillId ? {} : readImportMetadata(form);
      const reply = { addedCount: 0, existingCount: 0, failures: [] as NonNullable<ImportResult["failures"]> };
      for (const path of selected) {
        try {
          const item = items.find((candidate) => (candidate.path ?? "") === path);
          const hasMatch = item && existingSkills.some((skill) => skill.name.trim().toLocaleLowerCase() === item.name.trim().toLocaleLowerCase());
          const part = await commitUpload<ImportResult>({
            uploadId,
            skillPaths: [path],
            targetSkillId: skillId || targets[path] || undefined,
            makeDefault: !!skillId && makeDefault,
            createSeparate: !!hasMatch && !skillId && !targets[path],
            directoryUpload: directory,
            metadata,
          });
          reply.addedCount += part.addedCount ?? 0;
          reply.existingCount += part.existingCount ?? 0;
          reply.failures.push(...(part.failures ?? []));
        } catch (err) {
          reply.failures.push({ path, message: message(err) });
        }
      }
      const failed = new Set(reply.failures.map(({ path }) => path ?? ""));
      const remaining = items.filter((item) => !selected.includes(item.path ?? "") || failed.has(item.path ?? ""));
      setItems(remaining);
      setSelected(remaining.filter((item) => !item.problem).slice(0, skillId ? 1 : importLimit).map((item) => item.path ?? ""));
      const total = {
        ...reply,
        addedCount: (result?.addedCount ?? 0) + (reply.addedCount ?? 0),
        existingCount: (result?.existingCount ?? 0) + (reply.existingCount ?? 0),
      };
      setResult(total);
      onComplete(total, remaining.length > 0, !!skillId && makeDefault);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
      onBusyChange?.(false);
    }
  }

  return (
    <div className="form-stack">
      <div className="field-stack">
        {sourceName && !choosing && (
          <div className="file-import-source">
            <span title={sourceName}>{sourceName}</span>
            <button type="button" className="text-button" disabled={busy} onClick={() => setChoosing(true)}>{t("intake.choose.another.file")}</button>
          </div>
        )}
        <div hidden={!choosing}>
          <div className="field-card">
            <div className="field-card-heading">
              <button type="button" className="secondary icon-button" disabled={busy} onClick={() => fileInput.current?.click()}>
                <FolderPlus size={16} strokeWidth={1.7} aria-hidden="true" /> {t("review.choose.folder")}
              </button>
              <button type="button" className="secondary icon-button" disabled={busy} onClick={() => zipInput.current?.click()}>
                <FileArchive size={16} strokeWidth={1.7} aria-hidden="true" /> {t("intake.choose.zip.file")}
              </button>
            </div>
            <div className="field-card-value" title={sourceName || undefined}>
              {sourceName || t("intake.choose.a.folder.or.archive.containing")}
            </div>
          </div>
          <input
            type="file"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            disabled={busy}
            ref={(input) => { fileInput.current = input; directoryInput(input); }}
            onChange={(event) => void read(event.currentTarget, true)}
          />
          <input
            type="file"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            accept=".zip,application/zip"
            disabled={busy}
            ref={zipInput}
            onChange={(event) => void read(event.currentTarget, false)}
          />
        </div>
      </div>
      <Failure error={error} />
      <ImportFeedback result={result} />
      {busy && !uploadId && <p role="status"><Loading>{t("intake.loadingSource", { source: t(directory ? "intake.directory" : "intake.zip") })}</Loading></p>}
      {uploadId && items.length === 0 && !result && <p className="hint" role="status">{t("intake.no.skills.found.check.for.skill")}</p>}
      {items.length > 0 && (
        <form key={uploadId} className="form-stack intake-preview" onSubmit={commit}>
          <div className="intake-results-heading">
            <h3>{skillId ? t("intake.select.version.content.to.import") : t("intake.select.skills.to.save")}</h3>
          </div>
          {directory && !skillId && <p className="hint">{t("intake.files.are.checked.when.saving.identical")}</p>}
          <CandidatePicker
            items={items}
            selected={selected}
            disabled={busy}
            single={!!skillId}
            onChange={setSelected}
            detail={skillId ? undefined : (item) => {
              const matches = existingSkills.filter((skill) => skill.name.trim().toLocaleLowerCase() === item.name.trim().toLocaleLowerCase());
              if (!matches.length) return null;
              const path = item.path ?? "";
              return (
                <fieldset className="import-matches" disabled={busy}>
                  <legend>{t("intake.a.skill.with.this.name.exists")}</legend>
                  <label className="radio-row">
                    <input type="radio" name={`target-${path}`} checked={!targets[path]} onChange={() => setTargets((current) => ({ ...current, [path]: "" }))} />
                    <span>{t("intake.save.separately.as.a.new.skill")}</span>
                  </label>
                  {matches.map((skill) => (
                    <label className="radio-row" key={skill.id}>
                      <input
                        type="radio"
                        name={`target-${path}`}
                        checked={targets[path] === skill.id}
                        disabled={!!item.contentDigest && digests[skill.id]?.includes(item.contentDigest)}
                        onChange={() => setTargets((current) => ({ ...current, [path]: skill.id }))}
                      />
                      <span>
                        {t("intake.save.as.a.new.version.of")}{" "}
                        {item.contentDigest && digests[skill.id]?.includes(item.contentDigest) && (
                          <span className="import-match-notice">{t("intake.identical.content.already.exists.no.import")}</span>
                        )}
                        <small>
                          {t("intake.source", { source: sourceLabel(skill) === "未标注" ? t("intake.unspecifiedSource") : sourceLabel(skill) === sourceNames.folder ? t("common.localDirectory") : sourceLabel(skill) === sourceNames.zip_url ? t("library.dialog.sourceArchiveUrl") : sourceLabel(skill) })}
                          {skill.localPath ? ` · ${skill.localPath}` : skill.repositoryPath ? ` · ${skill.repositoryPath}` : ""}
                        </small>
                        {skill.defaultVersion && (
                          <small>
                            {t("intake.defaultSaved", { date: versionLabel(skill.defaultVersion) })}
                          </small>
                        )}
                        {skill.description && skill.description !== item.description && <small>{skill.description}</small>}
                      </span>
                    </label>
                  ))}
                </fieldset>
              );
            }}
          />
          {!skillId && (
            <ImportMetadataFields
              categories={categories}
              existingTags={existingTags}
              defaultSource={directory ? "本机目录" : "ZIP 文件"}
              initialSource={directory ? "本机目录" : "ZIP 文件"}
              disabled={busy}
            />
          )}
          {skillId && <DefaultVersionOption checked={makeDefault} onChange={setMakeDefault} disabled={busy} />}
          <div className="dialog-actions">
            <button type="submit" disabled={busy || !selected.length}>
              {busy ? (skillId ? <Loading>{t("intake.importing")}</Loading> : <Loading>{t("common.saving")}</Loading>) : skillId ? t("remaining.save.new.version") : t("intake.saveCount", { count: selected.length })}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
