import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = ts.transpileModule(
  await readFile(new URL("../app/recommendation-prompt.ts", import.meta.url), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
).outputText;
const {
  buildCustomSkillPrompt,
  buildRecommendationPrompt,
  compactProjectPath,
  projectSkillDirectories,
  projectSkillsSubdir,
  workspaceProjectRoot,
} = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);

test("workspaceProjectRoot strips standard skill directories", () => {
  assert.equal(workspaceProjectRoot("/repo/demo/.agents/skills/"), "/repo/demo");
  assert.equal(workspaceProjectRoot("/repo/demo/.claude/skills"), "/repo/demo");
  assert.equal(workspaceProjectRoot("/repo/demo/.codex/skills"), "/repo/demo");
  assert.equal(workspaceProjectRoot("/repo/demo/.github/skills"), "/repo/demo");
  assert.equal(workspaceProjectRoot("/repo/demo"), "/repo/demo");
});

test("projectSkillsSubdir extracts configured skill subdir or falls back to .agents/skills", () => {
  assert.equal(projectSkillsSubdir("/repo/demo/.claude/skills"), ".claude/skills");
  assert.equal(projectSkillsSubdir("/repo/demo/.codex/skills/"), ".codex/skills");
  assert.equal(projectSkillsSubdir("/repo/demo"), ".agents/skills");
  assert.equal(projectSkillsSubdir(""), ".agents/skills");
});

test("projectSkillDirectories deduplicates extra and standard skill directories", () => {
  assert.deepEqual(
    projectSkillDirectories("/repo/demo/", ["/repo/demo/.claude/skills/", "/repo/demo/custom-skills"]),
    [
      "/repo/demo/.claude/skills",
      "/repo/demo/custom-skills",
      "/repo/demo/.agents/skills",
      "/repo/demo/.codex/skills",
      "/repo/demo/.github/skills",
    ],
  );
});

test("compactProjectPath keeps short paths and compacts deep paths", () => {
  assert.equal(compactProjectPath("/a/b/c"), "/a/b/c");
  assert.equal(compactProjectPath("/Users/alice/work/team/skillhub"), "…/work/team/skillhub");
});

test("buildRecommendationPrompt guides targeted search and skipping installed skills", () => {
  const prompt = buildRecommendationPrompt("/repo/demo");
  assert.match(prompt, /\/repo\/demo/);
  assert.match(prompt, /search_skills/);
  assert.match(prompt, /跳过项目现有技能目录中已安装的技能/);
});

test("buildCustomSkillPrompt honors custom skills subdir", () => {
  const prompt = buildCustomSkillPrompt(
    "/repo/demo",
    { suggestedName: "api-guard", purpose: "校验接口契约", keyRules: ["禁止绕过鉴权"] },
    ".claude/skills",
  );
  assert.match(prompt, /\.claude\/skills\/api-guard\/SKILL\.md/);
  assert.match(prompt, /校验接口契约/);
  assert.match(prompt, /禁止绕过鉴权/);
});
