import { tokenHint, useTokenCount } from "./use-token-count";
import { ArrowLeft, ChevronRight, FileText, Files, Folder, List } from "lucide-react";
import { isValidElement, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { getVersionContent, getVersionFile, getWorkspaceSkill } from "@/generated/api-client";
import { useI18n } from "@/i18n/context";
import { canPickDirectory, message } from "./library-api";
import { Loading } from "./loading";
import SkillCode, { fileLanguage } from "./skill-code";
import { createSlugger, extractHeadings, fileTree, markdownBody, resolveRelative, type FileTreeNode, type MarkdownHeading } from "./skill-content-utils";
import { BackToTop, CopyButton, LoadError, PageState } from "./skill-ui";

type Preview = { text?: string; size?: number; binary?: boolean; tooLarge?: boolean; imageData?: string; imageType?: string };
type Contents = { description?: string; files?: string[] };

function FileTree({ tree, selected, onSelect, prefix = "" }: { tree: FileTreeNode; selected: string; onSelect: (path: string) => void; prefix?: string }) {
  return (
    <ul className="skill-file-tree">
      {tree.files.map((path) => (
        <li key={path}>
          <button type="button" aria-pressed={selected === path} title={path} onClick={() => onSelect(path)}>
            <FileText size={15} strokeWidth={1.7} aria-hidden="true" />
            <span>{path.split("/").at(-1)}</span>
          </button>
        </li>
      ))}
      {[...tree.directories].map(([name, child]) => (
        <li key={name}>
          <FileDirectory name={name} tree={child} selected={selected} onSelect={onSelect} prefix={`${prefix}${name}/`} />
        </li>
      ))}
    </ul>
  );
}

function FileDirectory({ name, tree, selected, onSelect, prefix }: { name: string; tree: FileTreeNode; selected: string; onSelect: (path: string) => void; prefix: string }) {
  const [open, setOpen] = useState(() => selected.startsWith(prefix));
  useEffect(() => { if (selected.startsWith(prefix)) setOpen(true); }, [selected, prefix]);
  return (
    <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        <ChevronRight className="skill-file-chevron" size={14} strokeWidth={1.7} aria-hidden="true" />
        <Folder size={15} strokeWidth={1.7} aria-hidden="true" />
        <span>{name}</span>
      </summary>
      <FileTree tree={tree} selected={selected} onSelect={onSelect} prefix={prefix} />
    </details>
  );
}

function nodeText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) return nodeText(node.props.children);
  return "";
}

function HeadingList({ headings, onSelect }: { headings: MarkdownHeading[]; onSelect?: () => void }) {
  return (
    <ul className="skill-toc-list">
      {headings.map((item) => (
        <li key={item.id} className={item.level === 3 ? "is-nested" : undefined}>
          <a href={`#${item.id}`} onClick={onSelect}>{item.text}</a>
        </li>
      ))}
    </ul>
  );
}

function ImagePreview({ src, path, size }: { src: string; path: string; size: number }) {
  const { t } = useI18n();
  const [dimensions, setDimensions] = useState("");
  const [failed, setFailed] = useState(false);
  const sizeLabel = size < 1024 ? t("content.bytesLabel", { size }) : `${(size / 1024).toFixed(1)} KB`;
  return (
    <figure className="skill-image-preview">
      <div className="skill-image-stage">
        {failed ? <p role="status">{t("content.imageError")}</p> : (
          <img
            src={src}
            alt={path}
            onLoad={(event) => setDimensions(t("content.imageDimensions", { width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight }))}
            onError={() => setFailed(true)}
          />
        )}
      </div>
      <figcaption>{dimensions && <span>{dimensions}</span>}<span>{sizeLabel}</span></figcaption>
    </figure>
  );
}

export default function SkillContent({
  skillId,
  versionId,
  available,
  description,
  workspaceDirectory,
  sidebar,
}: {
  skillId: string;
  versionId: string;
  available: boolean;
  description: string;
  workspaceDirectory?: string;
  sidebar?: ReactNode;
}) {
  const { locale, t } = useI18n();
  const [listError, setListError] = useState("");
  const [listRevision, setListRevision] = useState(0);
  const [fileRevision, setFileRevision] = useState(0);
  const [contents, setContents] = useState<Contents>({});
  const [path, setPath] = useState("SKILL.md");
  const [filesOpen, setFilesOpen] = useState(false);
  const [tocMobileOpen, setTocMobileOpen] = useState(false);
  const [history, setHistory] = useState<{ path: string; y: number }[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const position = useRef<number | null>(null);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const reader = useRef<HTMLElement>(null);
  const moveToPreview = useRef(false);

  useEffect(() => {
    if (!available) return;
    const controller = new AbortController();
    const load = workspaceDirectory
      ? getWorkspaceSkill<Contents>({ directory: workspaceDirectory }, { signal: controller.signal })
      : getVersionContent<Contents>({ skillId, versionId }, { signal: controller.signal });
    setListError("");
    void load.then((result) => {
      if (!controller.signal.aborted) setContents(result);
    }, (err) => { if (!controller.signal.aborted) setListError(message(err)); });
    return () => controller.abort();
  }, [skillId, versionId, available, workspaceDirectory, listRevision]);

  useEffect(() => {
    if (!available) return;
    const controller = new AbortController();
    setPreview(null);
    setError("");
    const load = workspaceDirectory
      ? getWorkspaceSkill<Preview>({ directory: workspaceDirectory, filePath: path }, { signal: controller.signal })
      : getVersionFile<Preview>({ skillId, versionId, path }, { signal: controller.signal });
    void load.then((result) => {
      if (!controller.signal.aborted) setPreview(result);
    }, (err) => { if (!controller.signal.aborted) setError(message(err)); });
    return () => controller.abort();
  }, [skillId, versionId, path, available, workspaceDirectory, fileRevision]);

  useEffect(() => {
    if (!preview && !error) return;
    if (position.current !== null) {
      reader.current?.focus({ preventScroll: true });
      window.scrollTo(0, position.current);
      position.current = null;
    } else if (moveToPreview.current) {
      const target = previewHeading.current ?? reader.current;
      target?.focus({ preventScroll: true });
      const rect = target?.getBoundingClientRect();
      if (rect && (rect.top < 0 || rect.top > window.innerHeight * 0.6)) {
        target?.scrollIntoView({ block: "start" });
      }
    }
    moveToPreview.current = false;
  }, [preview, error]);

  function open(file: string) {
    if (file === path) return;
    setHistory((previous) => [...previous, { path, y: window.scrollY }]);
    moveToPreview.current = true;
    setPreview(null);
    setError("");
    setPath(file);
  }

  function back() {
    const prior = history.at(-1);
    if (!prior) return;
    position.current = prior.y;
    setHistory((previous) => previous.slice(0, -1));
    setPreview(null);
    setError("");
    setPath(prior.path);
  }

  const files = contents.files ?? [];
  const tree = useMemo(() => fileTree(files), [files]);
  const markdown = /\.(?:md|markdown|mdown)$/i.test(path);
  const markdownSource = preview && !preview.binary && !preview.tooLarge && markdown
    ? (path === "SKILL.md" ? markdownBody(preview.text ?? "") : preview.text ?? "")
    : "";
  const count = useTokenCount(path === "SKILL.md" && !!preview && !preview.binary && !preview.tooLarge);
  const bodyTokens = useMemo(() => count?.(markdownSource) ?? 0, [count, markdownSource]);
  const descriptionTokens = count?.((contents.description ?? description).trim()) ?? 0;
  const totalTokens = descriptionTokens + bodyTokens;
  const hasText = preview && !preview.binary && !preview.tooLarge && !!(markdown ? markdownSource : preview.text)?.trim();
  const headings = useMemo(() => (markdownSource ? extractHeadings(markdownSource) : []), [markdownSource]);
  const showFiles = files.length > 0;
  const showToc = headings.length >= 3;
  const headingSlug = createSlugger();
  const largeFileMessage = workspaceDirectory
    ? (canPickDirectory ? t("content.tooLargeLocal") : t("content.tooLargeHost"))
    : t("content.tooLargeZip");
  const image = preview?.imageData && /^(?:image\/png|image\/jpeg|image\/gif|image\/webp)$/.test(preview.imageType ?? "")
    ? `data:${preview.imageType};base64,${preview.imageData}` : "";
  const selectFile = (file: string) => { setFilesOpen(false); setTocMobileOpen(false); open(file); };

  return (
    <div className={`reading-layout${showFiles || showToc || sidebar ? " has-sidebar" : ""}`}>
      {(showFiles || showToc) && (
        <div className="skill-mobile-drawers">
          {showFiles && (
            <details className="skill-file-mobile" open={filesOpen} onToggle={(event) => setFilesOpen(event.currentTarget.open)}>
              <summary><Files className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /> {t("content.files")} <span className="hint">{files.length}</span></summary>
              <FileTree tree={tree} selected={path} onSelect={selectFile} />
            </details>
          )}
          {showToc && (
            <details className="skill-file-mobile" open={tocMobileOpen} onToggle={(event) => setTocMobileOpen(event.currentTarget.open)}>
              <summary><List className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /> {t("content.toc")} <span className="hint">{headings.length}</span></summary>
              <HeadingList headings={headings} onSelect={() => setTocMobileOpen(false)} />
            </details>
          )}
        </div>
      )}
      <section className="skill-content" ref={reader} tabIndex={-1} aria-label={t("content.previewAria")}>
        {!available ? <PageState title={t("content.unavailableTitle")} description={t("content.unavailableDesc")} /> : (
          <div className="skill-file-reader">
            <div className="skill-content-tools">
              {history.length > 0 && (
                <button type="button" className="text-button" onClick={back}>
                  <ArrowLeft className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /> {t("content.back")}
                </button>
              )}
              <h2 className="skill-file-title" ref={previewHeading} tabIndex={-1}>{path === "SKILL.md" ? <span title={path}>{t("content.instructions")}</span> : <code>{path}</code>}</h2>
              {contents.description && contents.description.trim() !== description.trim() && (
                <details className="disclosure"><summary>{t("content.originalDesc")}</summary><p>{contents.description}</p></details>
              )}
              {count && totalTokens > 0 && (
                <div className="skill-token-count" title={tokenHint()}>
                  <span>{t("content.tokensSummary", { desc: descriptionTokens.toLocaleString(locale), body: bodyTokens.toLocaleString(locale), total: totalTokens.toLocaleString(locale) })}</span>
                  <div aria-hidden="true"><div style={{ width: `${descriptionTokens / totalTokens * 100}%` }} /></div>
                </div>
              )}
              {preview?.text && !preview.binary && !preview.tooLarge && markdown && (
                <CopyButton
                  value={preview.text}
                  variant="secondary"
                  withIcon
                  className="skill-content-copy"
                  label={t("content.copySource")}
                  errorMessage={t("content.copyFailed")}
                />
              )}
            </div>
            {listError && !error && (
              <div className="inline-alert" role="alert">
                <span>{t("content.listError")}{listError}</span>
                <button type="button" className="secondary" onClick={() => setListRevision((value) => value + 1)}>{t("content.retryList")}</button>
              </div>
            )}
            {error && <LoadError title={t("content.previewErrorTitle")} error={error} retry={() => {
              if (listError) setListRevision((value) => value + 1);
              setFileRevision((value) => value + 1);
            }} />}
            {!preview && !error && <p role="status" className="empty-state"><Loading>{t("common.loading")}</Loading></p>}
            {preview?.binary && !preview.tooLarge && (image
              ? <ImagePreview key={path} src={image} path={path} size={preview.size ?? 0} />
              : <PageState title={t("content.binaryTitle")} description={t("content.binaryDesc", { size: preview.size ?? 0 })} />)}
            {preview?.tooLarge && <PageState title={t("content.tooLargeTitle")} description={largeFileMessage} />}
            {preview && !preview.binary && !preview.tooLarge && !hasText && (
              <PageState title={t("content.emptyTitle")} description={t("content.emptyDesc")} />
            )}
            {preview && hasText && (markdown ? (
              <article className="skill-markdown">
                <ReactMarkdown skipHtml disallowedElements={["img"]} remarkPlugins={[remarkGfm]} components={{
                  h1({ children }) { return <h2 id={headingSlug(nodeText(children))} className="skill-markdown-title">{children}</h2>; },
                  h2({ children }) { return <h2 id={headingSlug(nodeText(children))}>{children}</h2>; },
                  h3({ children }) { return <h3 id={headingSlug(nodeText(children))}>{children}</h3>; },
                  pre({ node, children }) {
                    const code = node?.children[0];
                    if (!code || code.type !== "element" || code.tagName !== "code") return <pre>{children}</pre>;
                    const text = code.children.map((child) => child.type === "text" ? child.value : "").join("");
                    const classes = code.properties.className;
                    const language = Array.isArray(classes) ? String(classes.find((name) => String(name).startsWith("language-")) ?? "").replace(/^language-/, "") : "";
                    return <SkillCode text={text} language={language} />;
                  },
                  table({ children }) { return <div className="skill-markdown-table" tabIndex={0} role="region" aria-label={t("content.tableAria")}><table>{children}</table></div>; },
                  a({ href, children }) {
                    if (!href) return <span>{children}</span>;
                    if (href.startsWith("#")) return <a href={href}>{children}</a>;
                    if (/^https?:\/\//i.test(href)) return <a href={href} target="_blank" rel="noreferrer">{children}</a>;
                    const file = resolveRelative(path, href);
                    return file ? <button type="button" className="text-button markdown-file-link" onClick={() => open(file)}>{children}</button> : <span>{children}</span>;
                  },
                }}>
                  {markdownSource}
                </ReactMarkdown>
              </article>
            ) : (
              <SkillCode key={path} text={preview.text ?? ""} language={fileLanguage(path)} />
            ))}
          </div>
        )}
      </section>
      {(showFiles || showToc || sidebar) && (
        <aside className="reading-sidebar">
          {showFiles && (
            <details className="skill-file-sidebar">
              <summary className="skill-toc-summary">
                <ChevronRight className="skill-file-chevron" size={14} strokeWidth={1.7} aria-hidden="true" />
                {t("content.skillFiles")} <span className="hint">{files.length}</span>
              </summary>
              <nav aria-label={t("content.fileTreeAria")}><FileTree tree={tree} selected={path} onSelect={selectFile} /></nav>
            </details>
          )}
          {showToc && (
            <details className="skill-toc-sidebar">
              <summary className="skill-toc-summary">
                <ChevronRight className="skill-file-chevron" size={14} strokeWidth={1.7} aria-hidden="true" />
                <span>{t("content.toc")}</span>
                <span className="hint">{headings.length}</span>
              </summary>
              <nav aria-label={t("content.docTocAria")}>
                <HeadingList headings={headings} />
              </nav>
            </details>
          )}
          {sidebar}
        </aside>
      )}
      <BackToTop />
    </div>
  );
}
