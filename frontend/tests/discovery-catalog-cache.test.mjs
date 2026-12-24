import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const fallback = JSON.parse(await readFile(new URL("../app/discovery-catalog-fallback.json", import.meta.url), "utf8"));
const input = (await readFile(new URL("../app/discovery-catalog-cache.ts", import.meta.url), "utf8"))
  .replace('import fallback from "./discovery-catalog-fallback.json";', `const fallback = ${JSON.stringify(fallback)};`);
const source = ts.transpileModule(input, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { bundledCatalog, readCatalog, writeCatalog } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);

test("bundled offline data covers only the two root lists", () => {
  assert.ok(bundledCatalog("topics", "").items.length > 0);
  assert.ok(bundledCatalog("official", "").items.length > 0);
  assert.equal(bundledCatalog("topic", "react"), null);
  assert.equal(bundledCatalog("creator", "anthropics"), null);
});

test("catalog cache persists by scope and tolerates unavailable storage", () => {
  const values = new Map();
  globalThis.localStorage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  const data = { title: "React", items: [{ id: "owner/repo/skill", title: "Skill" }] };
  writeCatalog("topic:react", data);
  assert.deepEqual(readCatalog("topic:react").data, data);
  assert.equal(readCatalog("creator:react"), null);
  globalThis.localStorage = { getItem() { throw new Error("unavailable"); }, setItem() { throw new Error("unavailable"); } };
  assert.equal(readCatalog("topic:react"), null);
  assert.doesNotThrow(() => writeCatalog("topic:react", data));
});

test("quota pressure evicts old entries and preserves the latest catalog", () => {
  const values = new Map();
  globalThis.localStorage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      if (value.length > 1500) throw new DOMException("full", "QuotaExceededError");
      values.set(key, value);
    },
  };
  for (let i = 0; i < 10; i++) {
    writeCatalog(`topic:${i}`, { title: `Topic ${i}`, items: [{ id: `${i}`, title: "x".repeat(300) }] });
  }
  assert.equal(readCatalog("topic:9").data.title, "Topic 9");
  assert.equal(readCatalog("topic:0"), null);
});

test("an entry larger than the quota does not erase the existing cache", () => {
  const values = new Map();
  globalThis.localStorage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      if (value.length > 1000) throw new DOMException("full", "QuotaExceededError");
      values.set(key, value);
    },
  };
  writeCatalog("topic:small", { title: "Small", items: [] });
  writeCatalog("topic:large", { title: "x".repeat(2000), items: [] });
  assert.equal(readCatalog("topic:small").data.title, "Small");
  assert.equal(readCatalog("topic:large"), null);
});
