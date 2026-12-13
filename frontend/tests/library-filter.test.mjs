import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = ts.transpileModule(
  await readFile(new URL("../app/library-filter.ts", import.meta.url), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
).outputText;
const {
  CURATED_CATEGORIES,
  CURATED_TAG_GROUPS,
  applyTagSuggestion,
  buildLibraryFilter,
  matchTagSuggestions,
  mergeCategorySuggestions,
  readFilterSelection,
  setFilterSelection,
  toggleFilterValue,
  toggleTagText,
  trailingTagQuery,
} = await import(
  `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`
);

test("setFilterSelection stores partial selections and clears parameter when empty or all selected", () => {
  const options = [{ value: "c:" }, { value: "c:dev" }, { value: "c:ops" }];
  const initial = new URLSearchParams("q=test");

  const partial = setFilterSelection(initial, "category", ["c:dev"], options);
  assert.deepEqual(readFilterSelection(partial, "category"), ["c:dev"]);
  assert.equal(partial.get("q"), "test");

  const full = setFilterSelection(partial, "category", ["c:", "c:dev", "c:ops"], options);
  assert.deepEqual(readFilterSelection(full, "category"), []);
  assert.equal(full.has("category"), false);

  const none = setFilterSelection(partial, "category", [], options);
  assert.equal(none.has("category"), false);
  assert.deepEqual(readFilterSelection(none, "category"), []);
});

test("toggleFilterValue adds and removes values incrementally without overwriting siblings", () => {
  const initial = new URLSearchParams("tag=t:react");
  const added = toggleFilterValue(initial, "tag", "t:css");
  assert.deepEqual(readFilterSelection(added, "tag"), ["t:react", "t:css"]);

  const removed = toggleFilterValue(added, "tag", "t:react");
  assert.deepEqual(readFilterSelection(removed, "tag"), ["t:css"]);

  const cleared = toggleFilterValue(removed, "tag", "t:css");
  assert.equal(cleared.has("tag"), false);
});

test("buildLibraryFilter strips category/tag prefixes", () => {
  const params = new URLSearchParams();
  params.set("q", "postgres");
  params.append("category", "c:database");
  params.append("category", "c:");
  params.append("tag", "t:neon");
  params.append("sourceKey", "github:neondatabase/agent-skills");

  const { filter } = buildLibraryFilter(params);
  assert.deepEqual(filter, {
    keyword: "postgres",
    sourceKeys: ["github:neondatabase/agent-skills"],
    categories: ["database", ""],
    tags: ["neon"],
    hasUpdate: false,
    pageSize: 100,
  });

  params.set("hasUpdate", "1");
  assert.equal(buildLibraryFilter(params).filter.hasUpdate, true);
});

test("toggleTagText adds, removes, and deduplicates comma-separated tags", () => {
  assert.equal(toggleTagText("", "Fino"), "Fino");
  assert.equal(toggleTagText("Fino，macOS", "React"), "Fino, macOS, React");
  assert.equal(toggleTagText("Fino, macOS, Fino", "macOS"), "Fino");
  assert.equal(toggleTagText("Fino", "Fino"), "");
});

test("CURATED_TAG_GROUPS defines categorized tags with non-empty unique entries", () => {
  assert.equal(CURATED_TAG_GROUPS.length, 9);
  for (const group of CURATED_TAG_GROUPS) {
    assert.ok(group.category.length > 0);
    assert.ok(group.tags.length > 0);
  }
});

test("mergeCategorySuggestions preserves curated order and appends unique custom categories", () => {
  const merged = mergeCategorySuggestions(["前端与UI", "自定义分类", "", " 前端与UI "]);
  assert.equal(merged[0], CURATED_CATEGORIES[0]);
  assert.equal(merged.at(-1), "自定义分类");
  assert.equal(merged.filter((c) => c === "前端与UI").length, 1);
});

test("trailingTagQuery extracts the active tag token after the last separator", () => {
  assert.equal(trailingTagQuery(""), "");
  assert.equal(trailingTagQuery("图像"), "图像");
  assert.equal(trailingTagQuery("React, 图像"), "图像");
  assert.equal(trailingTagQuery("React， "), "");
  assert.equal(trailingTagQuery("React, Next.js, "), "");
});

test("matchTagSuggestions ranks exact, prefix, and substring matches case-insensitively", () => {
  const candidates = ["Next.js", "React Native", "React", "UI/UX", "图像编辑", "图像生成"];
  assert.deepEqual(matchTagSuggestions("", candidates), []);
  assert.deepEqual(matchTagSuggestions("react", candidates), ["React", "React Native"]);
  assert.deepEqual(matchTagSuggestions("native", candidates), ["React Native"]);
  assert.deepEqual(matchTagSuggestions("图像", candidates), ["图像编辑", "图像生成"]);
});

test("applyTagSuggestion replaces partial trailing input or toggles exact/empty tokens", () => {
  assert.equal(applyTagSuggestion("图像", "图像生成"), "图像生成");
  assert.equal(applyTagSuggestion("React, 图像", "图像生成"), "React, 图像生成");
  assert.equal(applyTagSuggestion("React, 图", "React"), "React");
  assert.equal(applyTagSuggestion("React, ", "图像生成"), "React, 图像生成");
  assert.equal(applyTagSuggestion("React, 图像生成", "图像生成"), "React");
});
