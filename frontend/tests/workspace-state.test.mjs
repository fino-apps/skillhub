import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = ts.transpileModule(await readFile(new URL("../app/workspace-state.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { applyDetectedDirectory, defaults, discoverPresetWorkspaces, workspaceDirectories, workspaceRecoveryURL } = await import(`data:text/javascript;base64,${Buffer.from(source.replace('import { isDemo } from "@/lib/config";', "const isDemo = false;").replace(/import \{[^}]+\} from "@\/generated\/api-client";/, "")).toString("base64")}`);

test("directory detection keeps a manually changed project root and ignores stale paths", () => {
  const workspace = { id: "project", scope: "project", name: "Project", path: "/repo/project", projectRoot: "/custom/root" };
  assert.deepEqual(applyDetectedDirectory(workspace, "project", "/repo/project", "/repo/project/skills"), { ...workspace, path: "/repo/project/skills" });
  assert.equal(applyDetectedDirectory(workspace, "project", "/old/path", "/old/path/skills"), workspace);
});

test("recovery links retain the workspace and the selected additional directory", () => {
  const url = new URL(workspaceRecoveryURL({ id: "project-id", path: "/project/other skills" }, "trash"), "http://localhost");
  assert.equal(url.searchParams.get("workspace"), "project-id");
  assert.equal(url.searchParams.get("root"), "/project/other skills");
  assert.equal(url.searchParams.get("recover"), "trash");
});

test("workspace directories include additional paths and support legacy workspaces", () => {
  assert.deepEqual(workspaceDirectories({ path: "/project/skills" }), ["/project/skills"]);
  assert.deepEqual(workspaceDirectories({ path: "/project/skills", extraDirectories: ["/project/.claude/skills", ""] }), ["/project/skills", "/project/.claude/skills"]);
});

test("discovers available preset directories", () => {
  const results = [
    { id: "user-codex", name: "Codex", path: "/home/me/.codex/skills" },
    { id: "user-claude", name: "Claude Code", path: "/home/me/.claude/skills" },
    { id: "user-cursor", name: "Cursor", path: "/home/me/.cursor/skills", missing: true },
    { id: "user-junie", name: "Junie", path: "/home/me/.junie/skills", error: "not a directory" },
  ];
  const discovered = discoverPresetWorkspaces(results);
  assert.deepEqual(discovered, [
    ...defaults,
    { id: "auto-user-codex", name: "Codex", scope: "user", path: "/home/me/.codex/skills" },
    { id: "auto-user-claude", name: "Claude Code", scope: "user", path: "/home/me/.claude/skills" },
  ]);
});
