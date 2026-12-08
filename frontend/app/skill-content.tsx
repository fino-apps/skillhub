import { ArrowLeft, ChevronRight, FileText, Files, Folder } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { getVersionContent, getVersionFile, getWorkspaceSkill } from "@/generated/api-client";
import { canPickDirectory, message } from "./library-api";
import { Loading } from "./loading";
import SkillCode, { fileLanguage } from "./skill-code";
import { CopyButton, Failure } from "./skill-ui";

type Preview = { text?: string; size?: number; binary?: boolean; tooLarge?: boolean; imageData?: string; imageType?: string };
type Contents = { description?: string; files?: string[] };
type Tree = { files: string[]; directories: Map<string, Tree> };

function fileTree(files: string[]) {
  const root: Tree = { files: [], directories: new Map() };
  for (const file of files) {
    let current = root;
    for (const part of file.split("/").slice(0, -1)) {
      let folder = current.directories.get(part);
      if (!folder) {
        folder = { files: [], directories: new Map() };
        current.directories.set(part, folder);
      }
      current = folder;
    }
    current.files.push(file);
  }
  root.files.sort((a, b) => Number(b === "SKILL.md") - Number(a === "SKILL.md"));
  return root;
}

function FileTree({ tree, selected, onSelect, prefix = "" }: { tree: Tree; selected: string; onSelect: (path: string) => void; prefix?: string }) {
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

function FileDirectory({ name, tree, selected, onSelect, prefix }: { name: string; tree: Tree; selected: string; onSelect: (path: string) => void; prefix: string }) {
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

function resolveRelative(from: string, href: string) {
  let relative: string;
  try {
    relative = decodeURIComponent(href.split(/[?#]/, 1)[0]);
  } catch {
    return "";
  }
  if (!relative || relative.startsWith("/") || relative.includes("\\")) return "";
  const parts = from.split("/").slice(0, -1);
  for (const segment of relative.split("/")) {
    if (segment === "..") {
      if (!parts.length) return "";
      parts.pop();
    } else if (segment && segment !== ".") {
      parts.push(segment);
    }
  }
  return parts.join("/");
}

function markdownBody(text: string) {
  return text.replace(/^(?:\uFEFF)?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "");
}

function ImagePreview({ src, path, size }: { src: string; path: string; size: number }) {
  const [dimensions, setDimensions] = useState("");
  const [failed, setFailed] = useState(false);
  const sizeLabel = size < 1024 ? `${size} 字节` : `${(size / 1024).toFixed(1)} KB`;
  return (
    <figure className="skill-image-preview">
      <div className="skill-image-stage">
        {failed ? <p role="status">无法显示此图片，请下载后查看。</p> : (
          <img
            src={src}
            alt={path}
            onLoad={(event) => setDimensions(`${event.currentTarget.naturalWidth} × ${event.currentTarget.naturalHeight} 像素`)}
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
  const [contents, setContents] = useState<Contents>({});
  const [path, setPath] = useState("SKILL.md");
  const [filesOpen, setFilesOpen] = useState(false);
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
    void load.then(setContents, (err) => { if (!controller.signal.aborted) setError(message(err)); });
    return () => controller.abort();
  }, [skillId, versionId, available, workspaceDirectory]);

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
  }, [skillId, versionId, path, available, workspaceDirectory]);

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
  const tree = fileTree(files);
  const markdown = /\.(?:md|markdown|mdown)$/i.test(path);
  const largeFileMessage = workspaceDirectory
    ? `文件过大，请在${canPickDirectory ? "本机" : "后端所在机器上"}查看。`
    : "文件过大，可下载 ZIP 后查看。";
  const image = preview?.imageData && /^(?:image\/png|image\/jpeg|image\/gif|image\/webp)$/.test(preview.imageType ?? "")
    ? `data:${preview.imageType};base64,${preview.imageData}` : "";
  const selectFile = (file: string) => { setFilesOpen(false); open(file); };

  return (
    <div className={`reading-layout${files.length > 1 || sidebar ? " has-sidebar" : ""}`}>
      {files.length > 1 && (
        <details className="skill-file-mobile" open={filesOpen} onToggle={(event) => setFilesOpen(event.currentTarget.open)}>
          <summary><Files className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /> 文件 <span className="hint">{files.length}</span></summary>
          <FileTree tree={tree} selected={path} onSelect={selectFile} />
        </details>
      )}
      <section className="skill-content" ref={reader} tabIndex={-1} aria-label="文件预览">
        {!available ? <p className="empty-state">此版本的快照待补齐。</p> : (
          <div className="skill-file-reader">
            <div className="skill-content-tools">
              {history.length > 0 && (
                <button type="button" className="text-button" onClick={back}>
                  <ArrowLeft className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /> 返回
                </button>
              )}
              <h2 className="skill-file-title" ref={previewHeading} tabIndex={-1}><code>{path}</code></h2>
              {contents.description && contents.description.trim() !== description.trim() && (
                <details className="disclosure"><summary>原始描述</summary><p>{contents.description}</p></details>
              )}
              {preview && !preview.binary && !preview.tooLarge && markdown && (
                <CopyButton
                  value={preview.text ?? ""}
                  variant="secondary"
                  withIcon
                  className="skill-content-copy"
                  errorMessage="复制失败，请手动选择"
                />
              )}
            </div>
            <Failure error={error} />
            {!preview && !error && <p role="status" className="empty-state"><Loading>读取中…</Loading></p>}
            {preview?.binary && (image
              ? <ImagePreview key={path} src={image} path={path} size={preview.size ?? 0} />
              : <p className="empty-state">二进制文件 · {preview.size ?? 0} 字节</p>)}
            {preview?.tooLarge && <p className="empty-state">{largeFileMessage}</p>}
            {preview && !preview.binary && !preview.tooLarge && (markdown ? (
              <article className="skill-markdown">
                <ReactMarkdown skipHtml disallowedElements={["img"]} remarkPlugins={[remarkGfm]} components={{
                  h1({ children }) { return <h2 className="skill-markdown-title">{children}</h2>; },
                  pre({ node, children }) {
                    const code = node?.children[0];
                    if (!code || code.type !== "element" || code.tagName !== "code") return <pre>{children}</pre>;
                    const text = code.children.map((child) => child.type === "text" ? child.value : "").join("");
                    const classes = code.properties.className;
                    const language = Array.isArray(classes) ? String(classes.find((name) => String(name).startsWith("language-")) ?? "").replace(/^language-/, "") : "";
                    return <SkillCode text={text} language={language} />;
                  },
                  table({ children }) { return <div className="skill-markdown-table" tabIndex={0} role="region" aria-label="表格，可横向滚动"><table>{children}</table></div>; },
                  a({ href, children }) {
                    if (!href) return <span>{children}</span>;
                    if (href.startsWith("#")) return <a href={href}>{children}</a>;
                    if (/^https?:\/\//i.test(href)) return <a href={href} target="_blank" rel="noreferrer">{children}</a>;
                    const file = resolveRelative(path, href);
                    return file ? <button type="button" className="text-button markdown-file-link" onClick={() => open(file)}>{children}</button> : <span>{children}</span>;
                  },
                }}>
                  {path === "SKILL.md" ? markdownBody(preview.text ?? "") : preview.text ?? ""}
                </ReactMarkdown>
              </article>
            ) : (
              <SkillCode key={path} text={preview.text ?? ""} language={fileLanguage(path)} />
            ))}
          </div>
        )}
      </section>
      {(files.length > 1 || sidebar) && (
        <aside className="reading-sidebar">
          {files.length > 1 && (
            <nav className="skill-file-sidebar" aria-label="文件目录">
              <h2 className="skill-file-list-heading">文件 <span className="hint">{files.length}</span></h2>
              <FileTree tree={tree} selected={path} onSelect={selectFile} />
            </nav>
          )}
          {sidebar}
        </aside>
      )}
    </div>
  );
}
