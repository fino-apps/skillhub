import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = ts.transpileModule(await readFile(new URL("../app/skill-version.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { shortVersion, versionDigest, versionTitle } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);

test("version identity uses content digest for Git and workspace versions", () => {
  const git = { id: "git", commitSha: "ea7a3c90", contentDigest: "ae3cc0501234" };
  const workspace = { id: "", contentDigest: "ae3cc0501234" };
  assert.equal(versionDigest(git), workspace.contentDigest);
  assert.equal(shortVersion(git, [git]), shortVersion(workspace, [git]));
  assert.equal(shortVersion({ id: "legacy", commitSha: "ea7a3c90" }), "Digest unavailable");
});

test("different content digests extend overlapping prefixes", () => {
  const versions = [{ id: "1", contentDigest: "12345678aa" }, { id: "2", contentDigest: "12345678bb" }];
  assert.equal(shortVersion(versions[0], versions), "12345678a");
  assert.equal(shortVersion(versions[1], versions), "12345678b");
});

test("版本按时间显示，仅在时间重复或缺失时补充标识", () => {
  const item = { id: "1", contentDigest: "abcd1234ff", createTime: "2026-03-10T00:00:00Z" };
  assert.doesNotMatch(versionTitle(item, [item]), /abcd1234/);
  assert.match(versionTitle(item, [item, { ...item, id: "2", contentDigest: "defg" }]), /abcd1234/);
  assert.match(versionTitle({ id: "legacy" }, []), /legacy/);
});

test("missing version digest follows the interface language", () => {
  globalThis.document = { documentElement: { lang: "zh-CN" } };
  try {
    assert.equal(shortVersion({ id: "legacy" }), "摘要不可用");
  } finally {
    delete globalThis.document;
  }
});
