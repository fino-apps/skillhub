import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const compile = (source) => ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const url = (source) => `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
const candidates = url(compile(await readFile(new URL("../app/discovery-candidates.ts", import.meta.url), "utf8")));
const source = compile(await readFile(new URL("../app/discovery-batch-state.ts", import.meta.url), "utf8")).replace('"./discovery-candidates"', JSON.stringify(candidates));
const { statusCounts, reconcileGroups, isBatchComplete, buildInstalledDiscoveryIndex, discoveryInstalledKind, discoveryInstalledMatch, formatInstalls } = await import(url(source));

const skill = (name) => ({ id: `owner/repo/${name}`, name, source: "owner/repo", installs: 1 });
const makeGroup = () => ({ source: "owner/repo", commit: "old", candidates: [{ name: "a", path: "skills/a" }, { name: "b", path: "skills/b" }], items: [
  { skill: skill("a"), choice: "1", done: true },
  { skill: skill("b"), choice: "2", error: "network" },
  { skill: skill("missing"), choice: "" },
] });

test("current statuses are mutually exclusive even for a failed selected item", () => {
  const counts = statusCounts([makeGroup(), { source: "other/repo", error: "offline", items: [{ skill: skill("x"), choice: "" }] }]);
  assert.equal(counts.done, 1);
  assert.equal(counts.failed, 1);
  assert.equal(counts.ready, 0);
  assert.equal(counts.unmatched, 1);
  assert.equal(counts.scan_failed, 1);
  assert.equal(Object.values(counts).reduce((a, b) => a + b, 0), 4);
});

test("reconciliation recognizes existing sources even when the scanned commit differs", () => {
  const groups = [makeGroup()];
  groups[0].items[1].error = undefined;
  const skills = [{ id: "b-id", name: "b", repositoryUrl: "https://github.com/owner/repo", repositoryPath: "skills/b", defaultVersion: { id: "new", commitSha: "new" } }];
  const result = reconcileGroups(groups, skills);
  assert.equal(result[0].items[0].done, false);
  assert.equal(result[0].items[1].done, true);
  assert.equal(result[0].items[1].error, undefined);
  assert.equal(groups[0].items[0].done, true);
});

test("reconciliation keeps a reported failure even if its source exists", () => {
  const groups = [makeGroup()];
  const skills = [{ id: "b-id", name: "b", repositoryUrl: "https://github.com/owner/repo", repositoryPath: "skills/b" }];
  const result = reconcileGroups(groups, skills);
  assert.equal(result[0].items[1].done, false);
  assert.equal(result[0].items[1].error, "network");
  assert.equal(groups[0].items[0].done, true);
  assert.equal(groups[0].items[1].done, undefined);
});

test("reconciliation recognizes a repository-root candidate without a path field", () => {
  const group = { source: "owner/repo", commit: "old", candidates: [{ name: "root" }], items: [{ skill: skill("root"), choice: "1" }] };
  const skills = [{ id: "root", name: "root", repositoryUrl: "https://github.com/owner/repo", defaultVersion: { id: "v", commitSha: "old" } }];
  const result = reconcileGroups([group], skills);
  assert.equal(result[0].items[0].done, true);
});

test("600 item status totals remain consistent across repositories", () => {
  const groups = Array.from({ length: 78 }, (_, index) => ({ source: `owner/repo${index}`, items: [] }));
  for (let index = 0; index < 600; index++) {
    const group = groups[index % groups.length];
    group.items.push({ skill: { ...skill(`item${index}`), source: group.source }, choice: "" });
  }
  const counts = statusCounts(groups);
  assert.equal(counts.scan_pending, 600);
  assert.equal(Object.values(counts).reduce((a, b) => a + b, 0), 600);
});

test("large groups report selected and duplicate items consistently", () => {
  const size = 5000;
  const group = {
    source: "owner/repo",
    commit: "current",
    candidates: Array.from({ length: size }, (_, i) => ({ path: `skills/${i}` })),
    items: Array.from({ length: size }, (_, i) => ({ skill: skill(`item${i}`), choice: String(i + 1) })),
  };
  assert.equal(statusCounts([group]).ready, size);
  group.items[size - 1].choice = "1";
  assert.equal(statusCounts([group]).duplicate, size);
});

test("duplicate paths block only pending items and are excluded from ready", () => {
  const group = makeGroup();
  group.items[1].choice = "1";
  group.items[1].error = undefined;
  const counts = statusCounts([group]);
  assert.equal(counts.done, 1);
  assert.equal(counts.duplicate, 1);
  assert.equal(counts.ready, 0);
});

test("isBatchComplete returns true only when every item across groups is done", () => {
  assert.equal(isBatchComplete([]), false);
  assert.equal(isBatchComplete([{ source: "owner/repo", items: [] }]), false);
  assert.equal(isBatchComplete([makeGroup()]), false);
  assert.equal(isBatchComplete([{ source: "owner/repo", items: [{ skill: skill("a"), choice: "1", done: true }] }]), true);
});

test("installed discovery index distinguishes exact skill match from same-repo match", () => {
  const index = buildInstalledDiscoveryIndex([
    { id: "1", name: "React Tips", repositoryUrl: "https://github.com/vercel-labs/agent-skills.git", repositoryPath: "skills/react-best-practices" },
    { id: "2", name: "Local Only", localPath: "/tmp/local" },
  ]);
  assert.equal(discoveryInstalledKind({ id: "vercel-labs/agent-skills/react-best-practices", name: "react-best-practices", source: "vercel-labs/agent-skills", installs: 10 }, index), "skill");
  assert.deepEqual(discoveryInstalledMatch({ id: "vercel-labs/agent-skills/react-best-practices", name: "react-best-practices", source: "vercel-labs/agent-skills", installs: 10 }, index), { kind: "skill", skillId: "1" });
  assert.equal(discoveryInstalledKind({ id: "vercel-labs/agent-skills/other-id", name: "React Tips", source: "vercel-labs/agent-skills", installs: 10 }, index), "skill");
  assert.equal(discoveryInstalledKind({ id: "vercel-labs/agent-skills/unrelated", name: "unrelated", source: "vercel-labs/agent-skills", installs: 10 }, index), "repo");
  assert.equal(discoveryInstalledKind({ id: "other/repo/foo", name: "foo", source: "other/repo", installs: 10 }, index), null);
});

test("formatInstalls unifies numeric and string install counts into compact notation", () => {
  assert.deepEqual(formatInstalls(4915331), { label: "4.9M", exact: "4,915,331 installs" });
  assert.deepEqual(formatInstalls(4000000), { label: "4M", exact: "4,000,000 installs" });
  assert.deepEqual(formatInstalls(701123), { label: "701.1K", exact: "701,123 installs" });
  assert.deepEqual(formatInstalls(999), { label: "999", exact: "999 installs" });
  assert.deepEqual(formatInstalls("4.4M"), { label: "4.4M" });
  assert.deepEqual(formatInstalls("1,234"), { label: "1.2K", exact: "1,234 installs" });
  assert.deepEqual(formatInstalls(""), { label: "" });
  assert.deepEqual(formatInstalls("1,234", "zh-CN"), { label: "1.2K", exact: "1,234 次安装" });
});
