import { useState, type ReactNode } from "react";
import { refractor } from "refractor";
import docker from "refractor/docker";
import jsx from "refractor/jsx";
import tsx from "refractor/tsx";
import toml from "refractor/toml";

refractor.register(docker);
refractor.register(jsx);
refractor.register(tsx);
refractor.register(toml);

const languages: Record<string, string> = {
  sh: "bash", bash: "bash", zsh: "bash", shell: "bash", console: "bash",
  js: "javascript", mjs: "javascript", cjs: "javascript",
  ts: "typescript", py: "python", rb: "ruby", rs: "rust",
  yml: "yaml", html: "markup", xml: "markup", svg: "markup", md: "markdown",
  dockerfile: "docker", env: "bash", text: "", txt: "",
};

export function fileLanguage(path: string) {
  const name = path.split("/").at(-1)?.toLowerCase() ?? "";
  const extension = name.includes(".") ? name.split(".").at(-1) ?? "" : name;
  return languages[extension] ?? extension;
}

function highlighted(text: string, language: string): ReactNode {
  const normalized = languages[language.toLowerCase()] ?? language.toLowerCase();
  if (!normalized || !refractor.registered(normalized) || text.length > 200_000) return text;
  const render = (nodes: ReturnType<typeof refractor.highlight>["children"]): ReactNode => nodes.map((node, index) => {
    if (node.type === "text") return node.value;
    if (node.type === "element") return <span key={index} className={(node.properties.className as string[] | undefined)?.join(" ")}>{render(node.children)}</span>;
    return null;
  });
  return render(refractor.highlight(text, normalized).children);
}

export default function SkillCode({ text, language = "" }: { text: string; language?: string }) {
  const [status, setStatus] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setStatus("已复制");
    } catch {
      setStatus("复制失败，请手动选择");
    }
  }

  return <div className="skill-code-block">
    <div className="skill-code-toolbar"><span>{language || "文本"}</span><button type="button" onClick={() => void copy()}>{status === "已复制" ? "已复制" : "复制"}</button><span role="status" className={status === "已复制" ? "sr-only" : "skill-code-status"}>{status}</span></div>
    <pre tabIndex={0}><code>{highlighted(text, language)}</code></pre>
  </div>;
}
