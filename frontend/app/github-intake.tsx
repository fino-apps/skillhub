import { t } from "@/i18n";
import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { findGitHubSkill, importSkill, previewImport } from "@/generated/api-client";
import { matchDiscoveryCandidates } from "./discovery-candidates";
import { parseGitHubLocation, type GitHubLocation } from "./github-url";
import { message, type Candidate, type ImportResult } from "./library-api";
import { Loading } from "./loading";
import { CandidatePicker, ImportFeedback, ImportMetadataFields, readImportMetadata } from "./local-intake";
import { Failure } from "./skill-ui";

type Preview = {
  resolvedCommitSha: string;
  skills?: Candidate[];
};

export default function GitHubIntake({
  categories,
  existingTags,
  onComplete,
  onInstall,
  installLabel = t("library.actions.addToAssistant"),
  onBusyChange,
  initialLink = "",
  initialSkillId,
}: {
  categories: string[];
  existingTags: string[];
  installLabel?: string;
  onInstall?: (skillId: string) => Promise<void>;
  onComplete: (result: ImportResult) => void;
  onBusyChange?: (busy: boolean) => void;
  initialLink?: string;
  initialSkillId?: string;
}) {
  const [preview, setPreview] = useState<{ link: string; source: GitHubLocation; result: Preview; skillId?: string; matchCount?: number } | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState<ImportResult | null>(null);
  const [lookup, setLookup] = useState<{ state: "idle" | "loading" | "missing" | "found" | "error"; skillId?: string }>({ state: "idle" });
  const [lookupRetry, setLookupRetry] = useState(0);

  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);

  useEffect(() => {
    if (!preview?.skillId || selected.length !== 1) {
      setLookup({ state: "idle" });
      return;
    }
    const controller = new AbortController();
    setLookup({ state: "loading" });
    void findGitHubSkill<{ skillId?: string }>({ repositoryUrl: preview.source.repositoryUrl, skillPath: selected[0] }, { signal: controller.signal }).then(
      (result) => { if (!controller.signal.aborted) setLookup(result.skillId ? { state: "found", skillId: result.skillId } : { state: "missing" }); },
      () => { if (!controller.signal.aborted) setLookup({ state: "error" }); },
    );
    return () => controller.abort();
  }, [preview, selected, lookupRetry]);

  async function scan(link: string, ref: string, path: string, skillId?: string, signal?: AbortSignal) {
    setPreview(null);
    setFeedback(null);
    setLookup({ state: "idle" });
    setBusy(true);
    setError("");
    try {
      const source = parseGitHubLocation(link, ref, path);
      const result = await previewImport<Preview>({ source, scanNested: !!skillId }, { signal });
      if (signal?.aborted) return;
      const matches = skillId ? matchDiscoveryCandidates(result.skills ?? [], skillId) : [];
      setPreview({ link, source, result, skillId, matchCount: matches.length });
      setSelected(skillId
        ? matches.length === 1 && !matches[0].problem ? [matches[0].path ?? ""] : []
        : (result.skills ?? []).filter((skill) => !skill.problem).slice(0, 100).map((skill) => skill.path ?? ""));
    } catch (err) {
      if (!signal?.aborted) setError(message(err));
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    if (!initialLink) return;
    const controller = new AbortController();
    void scan(initialLink, "", "", initialSkillId, controller.signal);
    return () => controller.abort();
  }, [initialLink, initialSkillId]);

  function inspect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    void scan(
      String(values.get("link")).trim(),
      String(values.get("ref")).trim(),
      String(values.get("path")).trim(),
      initialSkillId,
    );
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!preview || !selected.length || busy) return;
    const form = event.currentTarget;
    const install = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("name") === "install";
    const single = preview.skillId && selected.length === 1;
    if (single && lookup.state !== "missing" && !(install && lookup.skillId)) return;
    setBusy(true);
    setError("");
    try {
      if (install && lookup.skillId && onInstall) {
        await onInstall(lookup.skillId);
        return;
      }
      const metadata = readImportMetadata(form);
      const result = await importSkill<ImportResult>({
        repositoryUrl: preview.source.repositoryUrl,
        sourceRef: preview.source.ref,
        commitSha: preview.result.resolvedCommitSha,
        skillPaths: selected,
        metadata,
      });
      if (result.failures?.length) {
        setFeedback(result);
        setSelected(result.failures.map(({ path }) => path ?? ""));
      }
      if (!result.failures?.length && onInstall && single && install) {
        const { skillId } = await findGitHubSkill<{ skillId?: string }>({ repositoryUrl: preview.source.repositoryUrl, skillPath: selected[0] });
        if (!skillId) {
          onComplete(result);
          return;
        }
        setLookup({ state: "found", skillId });
        await onInstall(skillId);
      } else {
        onComplete(result);
      }
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  const singleMatch = Boolean(preview?.skillId && preview.matchCount === 1);
  const displayedItems = preview
    ? (preview.skillId && preview.matchCount ? matchDiscoveryCandidates(preview.result.skills ?? [], preview.skillId) : preview.result.skills ?? [])
    : [];
  const hiddenProblems = preview?.skillId && preview.matchCount
    ? (preview.result.skills ?? []).filter((item) => item.problem && !matchDiscoveryCandidates([item], preview.skillId!).length)
    : [];

  return (
    <div className="form-stack">
      {initialSkillId && (
        <p className="hint">{t("intake.trustAdd", { source: preview?.source.repositoryUrl ?? initialLink ?? "" })}</p>
      )}
      <details className="disclosure" open={!initialSkillId && !preview}>
        <summary>{preview ? t("intake.change.source.or.scan.options") : initialSkillId ? t("intake.source.and.scan.options") : t("intake.import.from.github")}</summary>
        <form className="form-stack" onSubmit={inspect} onChange={() => { setPreview(null); setFeedback(null); }}>
          <fieldset className="field-group" disabled={busy}>
            <label>
              {t("intake.repository.or.skill.folder.url")}
              <input name="link" type="url" defaultValue={initialLink} placeholder="https://github.com/owner/repo" required />
            </label>
            <details className="disclosure">
              <summary>{t("intake.specify.version.or.repository.path.optional")}</summary>
              <div className="field-group">
                <label>{t("remaining.branch.tag.or.commit")}<input name="ref" maxLength={200} /></label>
                <label>{t("intake.path.in.repository")}<input name="path" placeholder="skills/example" maxLength={1024} /></label>
              </div>
            </details>
          </fieldset>
          <div className="dialog-actions">
            <button className={preview ? "secondary" : undefined} type="submit" disabled={busy}>
              {busy && !preview ? <Loading>{t("remaining.scanning")}</Loading> : t("intake.preview.skills")}
            </button>
          </div>
        </form>
      </details>
      {initialSkillId && busy && !preview && <Loading>{t("intake.finding.skills")}</Loading>}
      <Failure error={error} />
      <ImportFeedback result={feedback} />
      {preview && (
        <div className="intake-preview form-stack">
          {!initialSkillId && <p className="hint">{t("intake.trustSave", { source: preview.source.repositoryUrl.replace("https://github.com/", "") })}</p>}
          <div className="intake-results-heading">
            <h3>{preview.result.skills?.length ? t("intake.select.skills.to.save") : t("intake.scan.results")}</h3>
            <details className="disclosure"><summary>{t("remaining.source.version")}</summary><code className="git-commit">{preview.result.resolvedCommitSha}</code></details>
          </div>
          {(preview.result.skills?.length ?? 0) > 0 ? (
            <form className="form-stack" onSubmit={save}>
              {preview.skillId && (preview.matchCount ?? 0) > 1 && (
                <p className="hint" role="status">
                  {t("intake.multiple", { name: preview.skillId })}
                </p>
              )}
              <CandidatePicker
                items={displayedItems}
                selected={selected}
                onChange={(items) => { setLookup({ state: "idle" }); setSelected(items); }}
                disabled={busy}
                single={singleMatch}
                showPath={!singleMatch && (!!preview.skillId || displayedItems.length > 1)}
              />
              {hiddenProblems.length > 0 && (
                <div className="hint" role="status">
                  {t("intake.other.directories.requiring.attention")}
                  <ul>{hiddenProblems.map((item) => <li key={item.path}>{item.path || t("intake.repository.root")} · {item.problem}</li>)}</ul>
                </div>
              )}
              {preview.skillId && lookup.state === "loading" && <p role="status"><Loading>{t("remaining.checking.library")}</Loading></p>}
              {preview.skillId && lookup.state === "error" && (
                <p role="alert" className="error-text">
                  {t("intake.unable.to.check.whether.it.is")}{" "}
                  <button type="button" className="text-button" onClick={() => setLookupRetry((value) => value + 1)}>{t("common.retry")}</button>
                </p>
              )}
              {preview.skillId && lookup.state === "found" && (
                <div className="dialog-actions">
                  <Link to={`/skills/${lookup.skillId}`}>{t("intake.saved.view.skill")}</Link>
                  {onInstall && lookup.skillId && <button type="submit" name="install" disabled={busy}>{installLabel}</button>}
                </div>
              )}
              {(!preview.skillId || selected.length !== 1 || lookup.state !== "found") && (
                <>
                  <ImportMetadataFields
                    categories={categories}
                    existingTags={existingTags}
                    defaultSource={preview.source.repositoryUrl.replace("https://github.com/", "").replace(/\.git$/i, "")}
                    defaultUrl={preview.link}
                    disabled={busy}
                  />
                  <div className="dialog-actions">
                    <button
                      type="submit"
                      className={onInstall && selected.length === 1 ? "secondary" : undefined}
                      disabled={busy || !selected.length || (!!preview.skillId && selected.length === 1 && lookup.state !== "missing")}
                    >
                      {busy ? <Loading>{t("common.saving")}</Loading> : onInstall && selected.length === 1 ? t("intake.save.only") : t("intake.saveCount", { count: selected.length })}
                    </button>
                    {onInstall && selected.length === 1 && (
                      <button type="submit" name="install" disabled={busy || lookup.state !== "missing"}>{t("intake.saveAnd", { action: installLabel })}</button>
                    )}
                  </div>
                </>
              )}
            </form>
          ) : (
            <p className="hint" role="status">{t("intake.no.skills.found.check.for.skill2")}</p>
          )}
        </div>
      )}
    </div>
  );
}
