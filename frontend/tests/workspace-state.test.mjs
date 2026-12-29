import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = ts.transpileModule(await readFile(new URL("../app/workspace-state.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { defaults, syncUserWorkspaces } = await import(`data:text/javascript;base64,${Buffer.from(source.replace('import { isDemo } from "@/lib/config";', "const isDemo = false;")).toString("base64")}`);

test("discovers existing directories, preserves manual entries and skips duplicates", () => {
  const manual = { id: "custom", name: "My Codex", scope: "user", path: "/home/me/.codex/skills/" };
  const state = { items: [...defaults, manual], selected: "custom" };
  const results = [
    { id: "user-codex", name: "Codex", path: "/home/me/.codex/skills" },
    { id: "user-claude", name: "Claude Code", path: "/home/me/.claude/skills" },
    { id: "user-cursor", name: "Cursor", path: "/home/me/.cursor/skills", missing: true },
    { id: "user-junie", name: "Junie", path: "/home/me/.junie/skills", error: "not a directory" },
  ];
  const synced = syncUserWorkspaces(state, results);
  assert.deepEqual(synced.items.map((item) => item.id), ["user-agents", "custom", "auto-user-claude"]);
  assert.equal(synced.selected, "custom");
  assert.equal(synced.presetsScanned, true);
  const removed = { ...synced, items: synced.items.filter((item) => item.id !== "auto-user-claude") };
  assert.deepEqual(syncUserWorkspaces(removed, results), removed);
});
