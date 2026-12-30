import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = ts.transpileModule(await readFile(new URL("../app/skill-guide.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { taskKeyword, skillGuide, usageExample, verificationExample, commonTasks, matchesTask } = await import(
  `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`
);

test("task shortcuts resolve to the original skill and example", () => {
  for (const guide of commonTasks) {
    const name = taskKeyword(guide.title);
    assert.equal(skillGuide({ name, repositoryUrl: `https://github.com/${guide.repository}` }), guide);
    assert.ok(usageExample(name, guide).includes(name));
  }
  assert.equal(taskKeyword(" 做 ppt "), "pptx");
  assert.equal(taskKeyword("写周报"), "internal-comms");
  assert.equal(taskKeyword("自定义搜索"), "自定义搜索");
});

test("skills from other sources keep their names and never inherit curated instructions", () => {
  assert.equal(skillGuide({ name: "pptx", repositoryUrl: "https://github.com/other/skills" }), undefined);
  assert.equal(skillGuide({ name: "constructor" }), undefined);
  assert.ok(usageExample("local-skill").includes("local-skill"));
});

test("workspace search accepts the same office tasks without losing literal search", () => {
  const skill = { name: "internal-comms", description: "Internal communications" };
  for (const query of ["周报", " 写周报 ", "写工作汇报", "INTERNAL", "communications"]) {
    assert.equal(matchesTask(skill, query), true);
  }
  assert.equal(matchesTask({ name: "custom", purpose: "周报" }, "周报"), true);
  assert.equal(matchesTask(skill, "处理表格"), false);
});

test("workspace search matches hyphens, underscores, and whitespace interchangeably", () => {
  const hyphenSkill = { name: "code-review", description: "Automated pull_request checks" };
  for (const query of ["code-review", "code_review", "code review", "CODE   REVIEW", "pull request", "pull-request"]) {
    assert.equal(matchesTask(hyphenSkill, query), true, `expected query ${query} to match`);
  }
  assert.equal(matchesTask(hyphenSkill, "code format"), false);
});

test("Codex examples use the installed skill name and keep guidance source-specific", () => {
  const name = "internal-comms";
  const guide = skillGuide({ name, repositoryUrl: "https://github.com/anthropics/skills" });
  assert.match(usageExample(name, guide, "codex"), /^\$internal-comms .*周报/);
  assert.match(guide.inputHint, /工作记录/);
  assert.match(usageExample(name, guide, "claude"), /^请使用「internal-comms」技能/);
  assert.doesNotMatch(usageExample(name, undefined, "codex"), /周报/);
  assert.doesNotMatch(usageExample("custom name", undefined, "codex"), /^\$/);
});

test("verification prompts name the skill without requesting real work", () => {
  const prompt = verificationExample("internal-comms", "codex");
  assert.match(prompt, /^\$internal-comms /);
  assert.match(prompt, /无法读取/);
  assert.match(prompt, /不要执行任务或修改文件/);
  assert.match(verificationExample("weekly-report", "claude"), /^请使用「weekly-report」技能/);
  assert.doesNotMatch(verificationExample("custom name", "codex"), /^\$/);
});

test("English workspace examples request explanation without taking action", () => {
  globalThis.document = { documentElement: { lang: "en-US" } };
  try {
    assert.match(usageExample("weekly-report", undefined, "codex"), /^\$weekly-report Briefly explain/);
    assert.match(verificationExample("weekly-report", "claude"), /^Use the weekly-report skill\./);
    assert.match(verificationExample("weekly-report", "claude"), /Do not execute tasks or modify files/);
  } finally {
    delete globalThis.document;
  }
});
