export type FileTreeNode = {
  files: string[];
  directories: Map<string, FileTreeNode>;
};

export function fileTree(files: string[]): FileTreeNode {
  const root: FileTreeNode = { files: [], directories: new Map() };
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

export function resolveRelative(from: string, href: string) {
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

export function markdownBody(text: string) {
  return text.replace(/^(?:\uFEFF)?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "");
}

export type MarkdownHeading = {
  level: 1 | 2 | 3;
  text: string;
  id: string;
};

function stripInlineMarkdown(text: string) {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/[*_~]+/g, "")
    .trim();
}

export function createSlugger() {
  const counts = new Map<string, number>();
  return (rawText: string) => {
    const base = rawText
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s-]/gu, "")
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "") || "section";
    const count = (counts.get(base) ?? 0) + 1;
    counts.set(base, count);
    return count === 1 ? base : `${base}-${count}`;
  };
}

export function extractHeadings(text: string): MarkdownHeading[] {
  const body = markdownBody(text);
  const slug = createSlugger();
  const headings: MarkdownHeading[] = [];
  let fence = "";

  for (const line of body.split(/\r?\n/)) {
    const trimmed = line.trim();
    const fenceMatch = /^(```+|~~~+)/.exec(trimmed);
    if (fenceMatch) {
      if (!fence) fence = fenceMatch[1][0];
      else if (trimmed.startsWith(fence.repeat(3))) fence = "";
      continue;
    }
    if (fence) continue;

    const match = /^(#{1,3})\s+(.+?)\s*#*\s*$/.exec(trimmed);
    if (!match) continue;
    const clean = stripInlineMarkdown(match[2]);
    if (!clean) continue;
    headings.push({
      level: match[1].length as 1 | 2 | 3,
      text: clean,
      id: slug(clean),
    });
  }
  return headings;
}
