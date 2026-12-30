import { useEffect, useState, type ReactNode } from "react";
import { refractor } from "refractor/core";
import { useI18n } from "@/i18n/context";
import { CopyButton } from "./skill-ui";

type Syntax = Parameters<typeof refractor.register>[0];

const languageLoaders: Record<string, () => Promise<{ default: Syntax }>> = {
  bash: () => import("refractor/bash"),
  css: () => import("refractor/css"),
  diff: () => import("refractor/diff"),
  docker: () => import("refractor/docker"),
  go: () => import("refractor/go"),
  ini: () => import("refractor/ini"),
  javascript: () => import("refractor/javascript"),
  json: () => import("refractor/json"),
  jsx: () => import("refractor/jsx"),
  makefile: () => import("refractor/makefile"),
  markdown: () => import("refractor/markdown"),
  markup: () => import("refractor/markup"),
  protobuf: () => import("refractor/protobuf"),
  python: () => import("refractor/python"),
  rust: () => import("refractor/rust"),
  sql: () => import("refractor/sql"),
  toml: () => import("refractor/toml"),
  tsx: () => import("refractor/tsx"),
  typescript: () => import("refractor/typescript"),
  yaml: () => import("refractor/yaml"),
};

const aliases: Record<string, string> = {
  sh: "bash", bash: "bash", zsh: "bash", shell: "bash", console: "bash", env: "bash",
  js: "javascript", mjs: "javascript", cjs: "javascript",
  ts: "typescript", py: "python", rs: "rust",
  yml: "yaml", html: "markup", xml: "markup", svg: "markup", md: "markdown",
  dockerfile: "docker", proto: "protobuf", mk: "makefile",
  text: "", txt: "",
};

const loadingLanguages = new Map<string, Promise<boolean>>();

function normalizeLanguage(language: string) {
  const key = language.trim().toLowerCase();
  return key in aliases ? aliases[key] : key;
}

function ensureLanguage(language: string): Promise<boolean> {
  if (!language || refractor.registered(language)) return Promise.resolve(refractor.registered(language));
  const loader = languageLoaders[language];
  if (!loader) return Promise.resolve(false);
  let pending = loadingLanguages.get(language);
  if (!pending) {
    pending = loader()
      .then((mod) => {
        refractor.register(mod.default);
        return true;
      })
      .catch(() => false);
    loadingLanguages.set(language, pending);
  }
  return pending;
}

export function fileLanguage(path: string) {
  const name = path.split("/").at(-1)?.toLowerCase() ?? "";
  const extension = name.includes(".") ? name.split(".").at(-1) ?? "" : name;
  return normalizeLanguage(extension);
}

function highlighted(text: string, normalized: string): ReactNode {
  if (!normalized || !refractor.registered(normalized) || text.length > 200_000) return text;
  const render = (nodes: ReturnType<typeof refractor.highlight>["children"]): ReactNode => nodes.map((node, index) => {
    if (node.type === "text") return node.value;
    if (node.type === "element") {
      return <span key={index} className={(node.properties.className as string[] | undefined)?.join(" ")}>{render(node.children)}</span>;
    }
    return null;
  });
  return render(refractor.highlight(text, normalized).children);
}

export default function SkillCode({ text, language = "" }: { text: string; language?: string }) {
  const { t } = useI18n();
  const normalized = normalizeLanguage(language);
  const [ready, setReady] = useState(() => !normalized || refractor.registered(normalized));

  useEffect(() => {
    if (!normalized || refractor.registered(normalized) || text.length > 200_000) {
      setReady(true);
      return;
    }
    let active = true;
    setReady(false);
    void ensureLanguage(normalized).then((loaded) => {
      if (active && loaded) setReady(true);
    });
    return () => { active = false; };
  }, [normalized, text.length]);

  return (
    <div className="code-block">
      <div className="code-toolbar">
        <span>{language || t("common.text")}</span>
        <CopyButton value={text} variant="secondary" errorMessage={t("common.copyError")} />
      </div>
      <pre tabIndex={0}><code>{ready ? highlighted(text, normalized) : text}</code></pre>
    </div>
  );
}
