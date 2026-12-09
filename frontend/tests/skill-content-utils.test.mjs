import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = ts.transpileModule(
  await readFile(new URL("../app/skill-content-utils.ts", import.meta.url), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
).outputText;
const { fileTree, markdownBody, resolveRelative } = await import(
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
