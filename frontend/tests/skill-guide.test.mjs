import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = ts.transpileModule(await readFile(new URL("../app/skill-guide.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { taskKeyword, skillGuide, usageExample, commonTasks } = await import(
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
