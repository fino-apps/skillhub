import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = ts.transpileModule(
  await readFile(new URL("../app/skill-content-utils.ts", import.meta.url), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
).outputText;
const { createSlugger, extractHeadings, fileTree, markdownBody, resolveRelative } = await import(
  `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`
);

test("fileTree puts SKILL.md first and builds nested directories", () => {
  const tree = fileTree([
    "README.md",
    "references/api/endpoints.md",
    "SKILL.md",
    "references/guide.md",
  ]);
  assert.deepEqual(tree.files, ["SKILL.md", "README.md"]);
  assert.deepEqual([...tree.directories.keys()], ["references"]);
  const refs = tree.directories.get("references");
  assert.deepEqual(refs.files, ["references/guide.md"]);
  assert.deepEqual(refs.directories.get("api").files, ["references/api/endpoints.md"]);
});

test("resolveRelative resolves sibling, nested, and parent paths safely", () => {
  assert.equal(resolveRelative("SKILL.md", "references/guide.md#intro"), "references/guide.md");
  assert.equal(resolveRelative("references/guide.md", "./other.md?raw=1"), "references/other.md");
  assert.equal(resolveRelative("references/api/a.md", "../guide.md"), "references/guide.md");
  assert.equal(resolveRelative("references/guide.md", "../../outside.md"), "");
  assert.equal(resolveRelative("SKILL.md", "/etc/passwd"), "");
  assert.equal(resolveRelative("SKILL.md", "references\\guide.md"), "");
  assert.equal(resolveRelative("SKILL.md", "%E0%A4%A"), "");
});

test("markdownBody strips YAML frontmatter including BOM and CRLF", () => {
  assert.equal(markdownBody("---\nname: demo\n---\n# Title\n"), "# Title\n");
  assert.equal(markdownBody("\uFEFF---\r\nname: demo\r\n---\r\nBody"), "Body");
  assert.equal(markdownBody("# Title\n\n---\nSection"), "# Title\n\n---\nSection");
});

test("extractHeadings skips fenced code blocks, strips inline syntax, and deduplicates slugs", () => {
  const md = [
    "---",
    "name: demo",
    "---",
    "# `Fino` Guide",
    "## 快速开始",
    "```bash",
    "# not a heading",
    "## also ignored",
    "```",
    "### [详细说明](https://example.com)",
    "## 快速开始",
    "#### Level 4 ignored",
  ].join("\n");

  assert.deepEqual(extractHeadings(md), [
    { level: 1, text: "Fino Guide", id: "fino-guide" },
    { level: 2, text: "快速开始", id: "快速开始" },
    { level: 3, text: "详细说明", id: "详细说明" },
    { level: 2, text: "快速开始", id: "快速开始-2" },
  ]);

  const slug = createSlugger();
  assert.equal(slug("Setup Flow"), "setup-flow");
  assert.equal(slug("Setup Flow"), "setup-flow-2");
});
