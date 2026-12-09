import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = ts.transpileModule(
  await readFile(new URL("../app/library-filter.ts", import.meta.url), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
).outputText;
const { buildLibraryFilter, readFilterSelection, setFilterSelection, toggleTagText } = await import(
  `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`
);

test("setFilterSelection omits parameter when all options are selected and marks explicit empty selection", () => {
  const options = [{ value: "c:" }, { value: "c:dev" }, { value: "c:ops" }];
  const initial = new URLSearchParams("q=test");

  const partial = setFilterSelection(initial, "category", ["c:dev"], options);
  assert.deepEqual(readFilterSelection(partial, "category"), ["c:dev"]);
  assert.equal(partial.get("q"), "test");

  const full = setFilterSelection(partial, "category", ["c:", "c:dev", "c:ops"], options);
  assert.equal(readFilterSelection(full, "category"), null);
  assert.equal(full.has("category"), false);

  const none = setFilterSelection(partial, "category", [], options);
  assert.equal(none.has("category"), true);
  assert.deepEqual(readFilterSelection(none, "category"), []);
});

test("buildLibraryFilter strips category/tag prefixes and detects explicit empty selection", () => {
  const params = new URLSearchParams();
  params.set("q", "postgres");
  params.append("category", "c:database");
  params.append("category", "c:");
  params.append("tag", "t:neon");
  params.append("sourceKey", "github:neondatabase/agent-skills");

  const { emptySelection, filter } = buildLibraryFilter(params);
  assert.equal(emptySelection, false);
  assert.deepEqual(filter, {
    keyword: "postgres",
    sourceKeys: ["github:neondatabase/agent-skills"],
    categories: ["database", ""],
    tags: ["neon"],
    pageSize: 30,
  });

  const emptyParams = new URLSearchParams("tag=");
  assert.equal(buildLibraryFilter(emptyParams).emptySelection, true);
});

test("toggleTagText adds, removes, and deduplicates comma-separated tags", () => {
  assert.equal(toggleTagText("", "Fino"), "Fino");
  assert.equal(toggleTagText("Fino，macOS", "React"), "Fino, macOS, React");
  assert.equal(toggleTagText("Fino, macOS, Fino", "macOS"), "Fino");
  assert.equal(toggleTagText("Fino", "Fino"), "");
});
