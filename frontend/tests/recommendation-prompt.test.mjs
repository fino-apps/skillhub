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
  compactProjectPath,
  directoriesOverlap,
  existingSkillKey,
  formatRecommendationPrompt,
  projectSkillDirectories,
  projectRootOf,
  projectSkillsSubdir,
  relativeSkillDirectory,
  workspaceProjectRoot,
} = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);

test("project roots and overlapping skill directories", () => {
  assert.equal(projectRootOf({ path: "/repo/project/skills", projectRoot: "/repo/project" }), "/repo/project");
  assert.equal(projectRootOf({ path: "/repo/project/.agents/skills" }), "/repo/project");
  assert.equal(directoriesOverlap("/repo/skills", "/repo/skills/generator/templates/skills"), true);
  assert.equal(directoriesOverlap("/repo/skills/../skills", "/repo/skills/"), true);
  assert.equal(directoriesOverlap("/repo/skills", "/repo/skills-other"), false);
});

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

test("formatRecommendationPrompt substitutes project path or fallback", () => {
  const template = "目标项目路径：{{PROJECT_PATH}}\n1. 调用 search_skills";
  assert.equal(formatRecommendationPrompt("", "/repo/demo"), "");
  assert.equal(
    formatRecommendationPrompt(template, "/repo/demo/"),
    "目标项目路径：/repo/demo\n1. 调用 search_skills",
  );
  assert.match(formatRecommendationPrompt(template, ""), /当前工作区根目录/);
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

test("existingSkillKey and relativeSkillDirectory normalize paths consistently", () => {
  assert.equal(existingSkillKey(".agents/skills/", "legacy-skill"), ".agents/skills/legacy-skill");
  assert.equal(existingSkillKey("\\.claude\\skills\\", "foo"), ".claude/skills/foo");
  assert.equal(existingSkillKey("", "foo"), "foo");
  assert.equal(relativeSkillDirectory("/repo/demo", "/repo/demo/.agents/skills/"), ".agents/skills");
  assert.equal(relativeSkillDirectory("/repo/demo", "/repo/demo"), ".");
});
