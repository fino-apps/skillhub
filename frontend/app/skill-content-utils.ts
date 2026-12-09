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
