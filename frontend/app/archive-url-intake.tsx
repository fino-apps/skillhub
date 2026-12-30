import { t } from "@/i18n";
import { useEffect, useState, type FormEvent } from "react";
import { commitArchiveUrl, previewArchiveUrl } from "@/generated/api-client";
import { message, type Candidate, type ImportResult } from "./library-api";
import { Loading } from "./loading";
import { CandidatePicker, ImportFeedback, ImportMetadataFields, readImportMetadata } from "./local-intake";
import { Failure } from "./skill-ui";

type ArchivePreview = {
  uploadId: string;
  skills?: Candidate[];
  archiveUrl: string;
  etag?: string;
  lastModified?: string;
};

export default function ArchiveUrlIntake({
  categories,
  existingTags,
  onComplete,
  onBusyChange,
}: {
  categories: string[];
  existingTags: string[];
  onComplete: (result: ImportResult) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [urlInput, setUrlInput] = useState("");
  const [preview, setPreview] = useState<ArchivePreview | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState<ImportResult | null>(null);

  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);

  async function inspect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = urlInput.trim();
    if (!target || busy) return;
    setBusy(true);
    setError("");
    setFeedback(null);
    setPreview(null);
    try {
      const result = await previewArchiveUrl<ArchivePreview>({ archiveUrl: target });
      setPreview(result);
      setSelected((result.skills ?? []).filter((skill) => !skill.problem).slice(0, 100).map((skill) => skill.path ?? ""));
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!preview || !selected.length || busy) return;
    setBusy(true);
    setError("");
    try {
      const metadata = readImportMetadata(event.currentTarget);
      const result = await commitArchiveUrl<ImportResult>({
        uploadId: preview.uploadId,
        archiveUrl: preview.archiveUrl,
        skillPaths: selected,
        etag: preview.etag || "",
        lastModified: preview.lastModified || "",
        metadata,
      });
      if (result.failures?.length) {
        setFeedback(result);
        setSelected(result.failures.map(({ path }) => path ?? ""));
      }
      onComplete(result);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="form-stack">
      <form className="form-stack" onSubmit={inspect}>
        <label>
          {t("intake.direct.https.zip.url")}
          <input
            type="url"
            value={urlInput}
            onChange={(event) => { setUrlInput(event.target.value); setPreview(null); setFeedback(null); }}
            placeholder="https://example.com/skills/my-skill.zip"
            disabled={busy}
            required
          />
        </label>
        <p className="hint">{t("intake.only.public.direct.https.archive.links")}</p>
        <div className="dialog-actions">
          <button className={preview ? "secondary" : undefined} type="submit" disabled={busy || !urlInput.trim()}>
            {busy && !preview ? <Loading>{t("intake.downloading.preview")}</Loading> : t("intake.preview.archive")}
          </button>
        </div>
      </form>
      <Failure error={error} />
      <ImportFeedback result={feedback} />
      {preview && (
        <div className="intake-preview form-stack">
          <div className="intake-results-heading">
            <h3>{preview.skills?.length ? t("intake.select.skills.to.save") : t("intake.no.valid.skills.found.in.the")}</h3>
          </div>
          {(preview.skills?.length ?? 0) > 0 && (
            <form className="form-stack" onSubmit={save}>
              <CandidatePicker
                items={preview.skills ?? []}
                selected={selected}
                disabled={busy}
                onChange={setSelected}
              />
              <ImportMetadataFields categories={categories} existingTags={existingTags} defaultSource="ZIP 直链" disabled={busy} />
              <div className="dialog-actions">
                <button type="submit" disabled={busy || !selected.length}>
                  {busy ? <Loading>{t("common.saving")}</Loading> : t("intake.saveSkills", { count: selected.length })}
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
