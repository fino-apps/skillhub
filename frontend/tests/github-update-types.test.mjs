import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = ts.transpileModule(await readFile(new URL("../app/github-update-types.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { normalizeGitHubSettings } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);

test("omitted Proto JSON booleans remain disabled in forms and backups", () => {
  assert.deepEqual(normalizeGitHubSettings({ intervalHours: 1 }), { enabled: false, intervalHours: 1, autoSave: false });
  assert.deepEqual(normalizeGitHubSettings({ enabled: true, intervalHours: 168, autoSave: true }), { enabled: true, intervalHours: 168, autoSave: true });
});
