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
          HTTPS ZIP 直链地址
          <input
            type="url"
            value={urlInput}
            onChange={(event) => { setUrlInput(event.target.value); setPreview(null); setFeedback(null); }}
            placeholder="https://example.com/skills/my-skill.zip"
            disabled={busy}
            required
          />
        </label>
        <p className="hint">仅支持公开的 HTTPS 压缩包直链（最大 64 MiB，自动拦截内网/回环地址）。导入后会记录 ETag / Last-Modified 以支持更新检查。</p>
        <div className="dialog-actions">
          <button className={preview ? "secondary" : undefined} type="submit" disabled={busy || !urlInput.trim()}>
            {busy && !preview ? <Loading>下载预览中…</Loading> : "预览压缩包"}
          </button>
        </div>
      </form>
      <Failure error={error} />
      <ImportFeedback result={feedback} />
      {preview && (
        <div className="intake-preview form-stack">
          <div className="intake-results-heading">
            <h3>{preview.skills?.length ? "确认要保存的技能" : "未在压缩包中找到有效技能"}</h3>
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
                  {busy ? <Loading>保存中…</Loading> : `保存 ${selected.length} 项技能`}
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
