import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const options = { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } };
const prompt = ts.transpileModule(await readFile(new URL("../app/recommendation-prompt.ts", import.meta.url), "utf8"), options).outputText;
const promptURL = `data:text/javascript;base64,${Buffer.from(prompt).toString("base64")}`;
const workspace = ts.transpileModule(await readFile(new URL("../app/workspace-state.ts", import.meta.url), "utf8"), options).outputText.replace('import { isDemo } from "@/lib/config";', "const isDemo = false;").replace(/import \{[^}]+\} from "@\/generated\/api-client";/, "");
const workspaceURL = `data:text/javascript;base64,${Buffer.from(workspace).toString("base64")}`;
const source = ts.transpileModule(await readFile(new URL("../app/workspace-conflicts.ts", import.meta.url), "utf8"), options).outputText
  .replace('import { t } from "@/i18n";', "const t = (key) => key;")
  .replace('import { listUserWorkspaces, scanProject } from "@/generated/api-client";', "const { listUserWorkspaces, scanProject } = globalThis.workspaceConflictAPI;")
  .replace('from "./recommendation-prompt"', `from "${promptURL}"`)
  .replace('from "./workspace-state"', `from "${workspaceURL}"`);

globalThis.workspaceConflictAPI = {
  listUserWorkspaces: async () => ({ workspaces: [] }),
  scanProject: async ({ resolveDirectories }) => ({ resolvedDirectories: resolveDirectories.map((path) => path.replace("/alias/", "/real/")) }),
};
const { findWorkspaceConflict } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);

test("matches a symlink alias against an additional project directory", async () => {
  const existing = { id: "old", name: "Project", scope: "project", projectRoot: "/real/project", path: "/real/project/one", extraDirectories: ["/real/project/two"] };
  const candidate = { id: "new", name: "Project", scope: "project", projectRoot: "/alias/project", path: "/alias/project/two" };
  assert.deepEqual(await findWorkspaceConflict(candidate, [existing]), { kind: "workspace", workspace: existing, directory: "/real/project/two" });
});

test("rejects overlapping directories within one project", async () => {
  const item = { id: "new", scope: "project", projectRoot: "/real/project", path: "/real/project/skills", extraDirectories: ["/alias/project/skills/child"] };
  assert.deepEqual(await findWorkspaceConflict(item, []), { kind: "internal" });
});
