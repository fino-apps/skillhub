import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = ts.transpileModule(await readFile(new URL("../app/request-cache.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { cachedFetch, invalidateCache } = await import(
  `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`
);

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

test("concurrent consumers share a request and failures can be retried", async () => {
  let calls = 0;
  const fetcher = async () => ++calls;
  assert.deepEqual(await Promise.all([cachedFetch("shared", fetcher), cachedFetch("shared", fetcher)]), [1, 1]);
  await assert.rejects(cachedFetch("error", async () => { throw new Error("offline"); }));
  assert.equal(await cachedFetch("error", fetcher), 2);
});

test("a late request cannot replace a forced refresh", async () => {
  const pending = deferred();
  const first = cachedFetch("refresh", () => pending.promise);
  await cachedFetch("refresh", async () => "new", { force: true });
  pending.resolve("old");
  assert.equal(await first, "old");
  assert.equal(await cachedFetch("refresh", async () => "miss"), "new");
});

test("invalidating a prefix detaches pending reads without affecting other keys", async () => {
  const pending = deferred();
  const first = cachedFetch("library:all", () => pending.promise);
  await cachedFetch("other", async () => 1);
  invalidateCache("library:");
  const next = cachedFetch("library:all", async () => "new");
  pending.resolve("old");
  await first;
  assert.equal(await next, "new");
  assert.equal(await cachedFetch("other", async () => 2), 1);
});

test("clearing all entries prevents pending reads from repopulating the cache", async () => {
  const first = cachedFetch("clear", async () => "old");
  invalidateCache();
  await first;
  assert.equal(await cachedFetch("clear", async () => "new"), "new");
});

test("the cache bounds retained entries and keeps recently used values", async () => {
  invalidateCache();
  for (let i = 0; i < 100; i++) await cachedFetch(`item:${i}`, async () => i);
  await cachedFetch("item:0", async () => -1);
  await cachedFetch("item:100", async () => 100);
  assert.equal(await cachedFetch("item:0", async () => -1), 0);
  assert.equal(await cachedFetch("item:1", async () => -1), -1);
});
