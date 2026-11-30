import { ArrowLeft, Files } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { getVersionContent, getVersionFile, getWorkspaceSkill } from "@/generated/api-client";
import { message } from "./library-api";
import { Failure } from "./skill-ui";
import SkillCode, { fileLanguage } from "./skill-code";

type Preview = { text?: string; size?: number; binary?: boolean; tooLarge?: boolean };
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
  return root;
}

function FileTree({ tree, selected, onSelect }: { tree: Tree; selected: string; onSelect: (path: string) => void }) {
  return <ul className="skill-file-tree">
    {[...tree.directories].map(([name, child]) => <li key={name}>
      <details><summary>{name}/</summary><FileTree tree={child} selected={selected} onSelect={onSelect} /></details>
    </li>)}
    {tree.files.map((path) => <li key={path}>
      <button type="button" className="skillhub-text-button" aria-pressed={selected === path} title={path}
        onClick={() => onSelect(path)}>{path.split("/").at(-1)}</button>
    </li>)}
  </ul>;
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

export default function SkillContent({ skillId, versionId, available, description, workspaceDirectory }: {
  skillId: string; versionId: string; available: boolean; description: string; workspaceDirectory?: string;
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
    const load = workspaceDirectory ? getWorkspaceSkill<Contents>({ directory: workspaceDirectory }, { signal: controller.signal }) : getVersionContent<Contents>({ skillId, versionId }, { signal: controller.signal });
    void load
      .then(setContents, (err) => { if (!controller.signal.aborted) setError(message(err)); });
    return () => controller.abort();
  }, [skillId, versionId, available, workspaceDirectory]);

  useEffect(() => {
    if (!available) return;
    const controller = new AbortController();
    setPreview(null);
    setError("");
    const load = workspaceDirectory ? getWorkspaceSkill<Preview>({ directory: workspaceDirectory, filePath: path }, { signal: controller.signal }) : getVersionFile<Preview>({ skillId, versionId, path }, { signal: controller.signal });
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
      target?.scrollIntoView({ block: "start" });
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

  if (!available) return <p className="skillhub-empty">此版本的快照待补齐。</p>;
  const files = contents.files ?? [];
  const tree = fileTree(files);
  const markdown = /\.(?:md|markdown|mdown)$/i.test(path);
  return <section className="skill-content" ref={reader} tabIndex={-1} aria-label="文件预览">
    <div className="skill-content-tools">
      {path !== "SKILL.md" && <button type="button" className="skillhub-text-button" onClick={back}><ArrowLeft className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /> 返回</button>}
      <h2 className="skill-file-title" ref={previewHeading} tabIndex={-1}><code>{path}</code></h2>
      {files.length > 1 && <details className="skill-disclosure skill-file-browser" open={filesOpen}
        onToggle={(event) => setFilesOpen(event.currentTarget.open)}>
        <summary><Files className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /> 文件 <span className="skillhub-hint">{files.length}</span></summary>
        <FileTree tree={tree} selected={path} onSelect={(file) => { setFilesOpen(false); open(file); }} />
      </details>}
      {contents.description && contents.description.trim() !== description.trim() &&
        <details className="skill-disclosure"><summary>原始描述</summary><p>{contents.description}</p></details>}
    </div>
    <Failure error={error} />
    {!preview && !error && <p role="status">读取中…</p>}
    {preview?.binary && <p>二进制文件 · {preview.size ?? 0} 字节</p>}
    {preview?.tooLarge && <p>{workspaceDirectory ? "文件过大，请在本地查看。" : "文件过大，可下载 ZIP 后查看。"}</p>}
    {preview && !preview.binary && !preview.tooLarge && (markdown
      ? <article className="skill-markdown">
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
          table({ children }) { return <div className="skill-markdown-table"><table>{children}</table></div>; },
          a({ href, children }) {
            if (!href) return <span>{children}</span>;
            if (href.startsWith("#")) return <a href={href}>{children}</a>;
            if (/^https?:\/\//i.test(href)) return <a href={href} target="_blank" rel="noreferrer">{children}</a>;
            const file = resolveRelative(path, href);
            return file ? <button type="button" className="skillhub-text-button markdown-file-link" onClick={() => open(file)}>{children}</button> : <span>{children}</span>;
          },
        }}>{path === "SKILL.md" ? markdownBody(preview.text ?? "") : preview.text ?? ""}</ReactMarkdown>
      </article>
      : <SkillCode key={path} text={preview.text ?? ""} language={fileLanguage(path)} />)}
  </section>;
}
