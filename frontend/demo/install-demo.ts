import { strToU8, zipSync } from "fflate";
import { t } from "@/i18n";
import {
  createInitialDemoState,
  DISCOVERY_BOARD,
  DISCOVERY_OFFICIAL,
  DISCOVERY_TOPICS,
  type DemoSkill,
  type DemoSkillVersion,
  type DemoState,
} from "./data";
import { buildDemoUsageStats } from "./usage";

const unsupported = () => fail(t("demo.unsupported"), 501);

let state: DemoState = createInitialDemoState();
let installed = false;

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8" } });

const fail = (message: string, status = 400) => json({ message }, status);

const readBody = async (init?: RequestInit): Promise<Record<string, unknown>> => {
  if (typeof init?.body !== "string") return {};
  try {
    return JSON.parse(init.body) as Record<string, unknown>;
  } catch {
    return {};
  }
};

const norm = (path: string) => path.replace(/\/+$/, "");

const repoKey = (url?: string) =>
  url?.trim() ? `repo:${url.trim().toLowerCase().replace(/\/+$/, "").replace(/\.git$/, "")}` : "";

const toVersion = (v: DemoSkillVersion) => ({
  id: v.id,
  skillId: v.skillId,
  digest: v.digest,
  contentDigest: v.contentDigest,
  available: v.available,
  createTime: v.createdAt,
  commitSha: v.commitSha ?? "",
  sourceRef: v.sourceRef ?? "",
});

const toSkill = (s: DemoSkill) => {
  const def = s.versions.find((v) => v.id === s.defaultVersionId) ?? s.versions[0];
  return {
    id: s.id,
    name: s.name,
    description: s.description,
    purpose: s.purpose,
    category: s.category,
    tags: s.tags,
    notes: s.notes,
    importKind: s.importKind,
    upstreamName: s.upstreamName ?? "",
    upstreamUrl: s.upstreamUrl ?? "",
    repositoryUrl: s.repositoryUrl ?? "",
    repositoryPath: s.repositoryPath ?? "",
    defaultVersion: def ? toVersion(def) : undefined,
  };
};

const findSkill = (id: string) => state.skills.find((s) => s.id === id);

const findVersion = (skillId: string, versionId?: string) => {
  const skill = findSkill(skillId);
  if (!skill) return undefined;
  return skill.versions.find((v) => v.id === (versionId || skill.defaultVersionId)) ?? skill.versions[0];
};

const findEntry = (directory: string) => {
  const target = norm(directory);
  for (const workspace of state.workspaces) {
    const entry = workspace.entries.find((e) => norm(e.directory) === target);
    if (entry) return { workspace, entry };
  }
  return undefined;
};

const findVersionById = (versionId: string) => {
  for (const skill of state.skills) {
    const version = skill.versions.find((v) => v.id === versionId);
    if (version) return version;
  }
  return undefined;
};

const resolveFiles = (ref: Record<string, unknown>): Record<string, string> => {
  const dir = typeof ref.workspaceDirectory === "string" ? ref.workspaceDirectory : typeof ref.directory === "string" ? ref.directory : "";
  if (dir) return findEntry(dir)?.entry.files ?? {};
  if (typeof ref.skillId === "string" && ref.skillId) {
    return findVersion(ref.skillId, typeof ref.versionId === "string" ? ref.versionId : undefined)?.files ?? {};
  }
  if (typeof ref.versionId === "string" && ref.versionId) {
    return findVersionById(ref.versionId)?.files ?? {};
  }
  return {};
};

const diffFiles = (left: Record<string, string>, right: Record<string, string>) =>
  [...new Set([...Object.keys(left), ...Object.keys(right)])]
    .sort()
    .map((path) => {
      const inL = path in left;
      const inR = path in right;
      const kind = !inL ? "ADDED" : !inR ? "DELETED" : left[path] !== right[path] ? "MODIFIED" : "UNCHANGED";
      return { path, kind, binary: false, leftText: left[path] ?? "", rightText: right[path] ?? "", detail: "" };
    })
    .filter((item) => item.kind !== "UNCHANGED");

function filterSkills(params: URLSearchParams) {
  const keyword = (params.get("keyword") ?? "").trim().toLowerCase();
  const categories = params.getAll("categories").filter(Boolean);
  const tags = params.getAll("tags").filter(Boolean);
  const sourceKeys = params.getAll("sourceKeys").filter(Boolean);
  const hasUpdate = params.get("hasUpdate") === "true";

  return state.skills.filter((s) => {
    if (keyword) {
      const haystack = [s.name, s.description, s.purpose, s.category, s.upstreamName ?? "", ...s.tags].join(" ").toLowerCase();
      if (!haystack.includes(keyword)) return false;
    }
    if (categories.length && !categories.includes(s.category)) return false;
    if (tags.length && !tags.every((t) => s.tags.includes(t))) return false;
    if (sourceKeys.length && !sourceKeys.includes(repoKey(s.repositoryUrl))) return false;
    if (hasUpdate && s.githubUpdate?.state !== "available") return false;
    return true;
  });
}

function computeFacets() {
  const repos = new Map<string, string>();
  for (const s of state.skills) {
    const key = repoKey(s.repositoryUrl);
    if (key && !repos.has(key)) repos.set(key, s.upstreamName || s.repositoryUrl!.replace(/^https?:\/\/github\.com\//i, ""));
  }
  return {
    categories: [...new Set(state.skills.map((s) => s.category).filter(Boolean))].sort(),
    tags: [...new Set(state.skills.flatMap((s) => s.tags).filter(Boolean))].sort(),
    sourceOptions: [...repos.entries()].map(([key, label]) => ({ key, label })),
  };
}

function handleSkillRoute(skillId: string, rest: string, method: string, url: URL, body: Record<string, unknown>) {
  const skill = findSkill(skillId);
  if (!skill) return fail("Skill not found", 404);

  if (rest === "" && method === "GET") return json({ skill: toSkill(skill) });
  if (rest === "" && method === "DELETE") {
    state.skills = state.skills.filter((s) => s.id !== skillId);
    return json({});
  }
  if (rest === "/metadata" && method === "PUT") {
    if (typeof body.purpose === "string") skill.purpose = body.purpose;
    if (typeof body.category === "string") skill.category = body.category;
    if (Array.isArray(body.tags)) skill.tags = body.tags.map(String).filter(Boolean);
    if (typeof body.notes === "string") skill.notes = body.notes;
    return json({ skill: toSkill(skill) });
  }
  if (rest === "/github-update" && method === "GET") {
    return json({
      update: skill.githubUpdate ?? { skillId, policy: "follow", sourceRef: "main", state: "up_to_date", commitSha: skill.versions[0]?.commitSha ?? "" },
    });
  }
  if (rest === "/versions" && method === "GET") {
    return json({ versions: skill.versions.map(toVersion), nextPageToken: "" });
  }

  const verMatch = rest.match(/^\/versions\/([^/:]+)(.*)$/);
  if (!verMatch) return unsupported();
  const [, rawVerId, verRest] = verMatch;
  const versionId = decodeURIComponent(rawVerId);
  const version = findVersion(skillId, versionId);
  if (!version) return fail("Version not found", 404);

  if (verRest === "/default") {
    skill.defaultVersionId = version.id;
    return json({});
  }
  if (verRest === "/content" && method === "GET") {
    return json({ description: version.description, files: Object.keys(version.files).sort() });
  }
  if (verRest === "/file" && method === "GET") {
    const text = version.files[url.searchParams.get("path") ?? "SKILL.md"];
    if (text === undefined) return fail("File not found", 404);
    return json({ text, size: new TextEncoder().encode(text).length, binary: false, tooLarge: false });
  }
  if (verRest === "/archive" && method === "GET") {
    const files = Object.fromEntries(Object.entries(version.files).map(([name, text]) => [`${skill.name}/${name}`, strToU8(text)]));
    return new Response(new Uint8Array(zipSync(files)), {
      status: 200,
      headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${skill.name}.zip"` },
    });
  }
  if (verRest === "" && method === "DELETE") {
    if (skill.versions.length <= 1) return fail("Keep at least one version", 400);
    skill.versions = skill.versions.filter((v) => v.id !== versionId);
    if (skill.defaultVersionId === versionId) skill.defaultVersionId = skill.versions[0].id;
    return json({});
  }
  return unsupported();
}

async function handleRequest(url: URL, init?: RequestInit): Promise<Response> {
  const method = (init?.method ?? "GET").toUpperCase();
  const path = url.pathname;
  const params = url.searchParams;
  const body = method === "GET" || method === "DELETE" ? {} : await readBody(init);

  // Skill sub-routes
  const skillMatch = path.match(/^\/skillhub\/v1\/skills\/([^/:]+)(.*)$/);
  if (skillMatch) return handleSkillRoute(decodeURIComponent(skillMatch[1]), skillMatch[2], method, url, body);

  const key = `${method} ${path}`;
  switch (key) {
    case "GET /skillhub/v1/app/info":
      return json({ version: "demo", platform: "web", isDesktop: false, updateSupported: false, releasesUrl: "https://github.com/fino-apps/skillhub/releases" });
    case "GET /skillhub/v1/facets":
      return json(computeFacets());
    case "GET /skillhub/v1/skills": {
      const skills = filterSkills(params);
      return json({ skills: skills.map(toSkill), totalCount: skills.length, nextPageToken: "" });
    }
    case "POST /skillhub/v1/skills:batchDelete": {
      const ids = new Set(Array.isArray(body.skillIds) ? body.skillIds.map(String) : []);
      state.skills = state.skills.filter((s) => !ids.has(s.id));
      return json({});
    }
    case "POST /skillhub/v1/skills:compare":
      return json({ files: diffFiles(resolveFiles((body.left ?? {}) as Record<string, unknown>), resolveFiles((body.right ?? {}) as Record<string, unknown>)) });
    case "POST /skillhub/v1/github-updates:statuses": {
      const ids = Array.isArray(body.skillIds) ? body.skillIds.map(String) : [];
      return json({ updates: ids.map((id) => findSkill(id)?.githubUpdate).filter(Boolean) });
    }
    case "GET /skillhub/v1/github-updates/settings":
      return json({ enabled: false, intervalHours: 24, autoSave: false, manualCheckState: "" });
    case "GET /skillhub/v1/workspaces/user":
      return json({
        workspaces: state.workspaces.filter((w) => w.scope === "user").map((w) => ({
          id: w.id,
          name: w.name,
          path: w.path,
          missing: false,
          skills: w.entries.map((e) => ({ path: e.name, name: e.name, description: e.description })),
        })),
      });
    case "POST /skillhub/v1/projects:scan": {
      const ws = state.workspaces.find((w) => norm(w.path) === norm(String(body.projectPath ?? "")));
      return json({ skills: (ws?.entries ?? []).map((e) => ({ path: e.name, name: e.name, description: e.description })) });
    }
    case "POST /skillhub/v1/workspaces/statuses": {
      const dirs = Array.isArray(body.directories) ? body.directories.map(String) : [];
      return json({
        statuses: dirs.map((directory) => {
          const found = findEntry(directory);
          if (!found) return { directory, linked: false, state: "unlinked" };
          const { entry } = found;
          const skill = entry.skillId ? findSkill(entry.skillId) : undefined;
          return {
            directory: entry.directory,
            linked: Boolean(entry.skillId),
            skillId: entry.skillId ?? "",
            skillName: skill?.name ?? entry.name,
            workspaceDigest: entry.workspaceDigest,
            targetVersionId: skill?.defaultVersionId ?? entry.versionId ?? "",
            state: entry.state,
            libraryMatch: entry.libraryMatch ?? "",
            librarySkillId: entry.libraryMatch ? findSkill(`sk-${entry.name}`)?.id ?? "" : "",
            librarySkillName: entry.libraryMatch ? entry.name : "",
            githubUpdate: skill?.githubUpdate,
          };
        }),
      });
    }
    case "GET /skillhub/v1/workspaces/skill": {
      const found = findEntry(params.get("directory") ?? "");
      if (!found) return fail("Workspace skill not found", 404);
      const text = found.entry.files[params.get("filePath") ?? "SKILL.md"] ?? found.entry.files["SKILL.md"] ?? "";
      return json({ name: found.entry.name, description: found.entry.description, files: Object.keys(found.entry.files).sort(), text, size: new TextEncoder().encode(text).length });
    }
    case "GET /skillhub/v1/workspaces/link": {
      const found = findEntry(params.get("directory") ?? "");
      if (!found?.entry.skillId) return json({ linked: false, state: "unlinked" });
      const skill = findSkill(found.entry.skillId);
      const target = skill?.versions.find((v) => v.id === skill.defaultVersionId);
      return json({
        linked: true,
        skillId: found.entry.skillId,
        skillName: skill?.name ?? found.entry.name,
        baseDigest: found.entry.baseDigest ?? "",
        workspaceDigest: found.entry.workspaceDigest,
        targetVersionId: target?.id ?? "",
        targetDigest: target?.digest ?? "",
        state: found.entry.state,
      });
    }
    case "POST /skillhub/v1/workspaces/link:apply": {
      const found = findEntry(String(body.directory ?? ""));
      const skill = found?.entry.skillId ? findSkill(found.entry.skillId) : undefined;
      const target = skill ? findVersion(skill.id, typeof body.versionId === "string" ? body.versionId : undefined) : undefined;
      if (!found || !skill || !target) return fail("Target version not found", 404);
      state.updates.unshift({ id: `upd-${Date.now()}`, directory: found.entry.directory, updatedAt: new Date().toISOString(), restored: false, previousFiles: { ...found.entry.files }, previousVersionId: found.entry.versionId ?? "" });
      Object.assign(found.entry, { files: { ...target.files }, versionId: target.id, baseDigest: target.digest, workspaceDigest: target.digest, state: "equal" });
      return json({ linked: true, skillId: skill.id, skillName: skill.name, baseDigest: target.digest, workspaceDigest: target.digest, targetVersionId: target.id, targetDigest: target.digest, state: "equal" });
    }
    case "POST /skillhub/v1/workspaces/skill:manage": {
      const action = String(body.action ?? "");
      const dir = norm(String(body.directory ?? ""));
      if (action === "install") {
        const skill = findSkill(String(body.skillId ?? ""));
        const ver = skill ? findVersion(skill.id, typeof body.versionId === "string" ? body.versionId : undefined) : undefined;
        const ws = state.workspaces.find((w) => norm(w.path) === dir);
        if (!skill || !ver || !ws) return unsupported();
        if (ws.entries.some((e) => e.name === skill.name)) return fail(`Target directory already exists: ${skill.name}`, 409);
        const targetDir = `${ws.path}/${skill.name}`;
        ws.entries.push({ directory: targetDir, name: skill.name, skillId: skill.id, versionId: ver.id, baseDigest: ver.digest, workspaceDigest: ver.digest, state: "equal", files: { ...ver.files }, description: skill.description });
        return json({ directory: targetDir });
      }
      if (action === "remove" || action === "delete") {
        const found = findEntry(dir);
        if (!found) return fail("Skill to remove not found", 404);
        found.workspace.entries = found.workspace.entries.filter((e) => e.directory !== found.entry.directory);
        const trashPath = `${found.workspace.path}/.trash/${found.entry.name}`;
        state.trash.unshift({ path: trashPath, name: found.entry.name, originalPath: found.entry.directory, deletedAt: new Date().toISOString(), state: "restorable", snapshotPath: trashPath, files: { ...found.entry.files }, description: found.entry.description });
        return json({ directory: found.entry.directory });
      }
      if (action === "restore") {
        const idx = state.trash.findIndex((t) => t.path === dir || t.originalPath === dir);
        if (idx < 0) return fail("No restorable item found", 404);
        const [item] = state.trash.splice(idx, 1);
        const ws = state.workspaces.find((w) => w.path === item.originalPath.replace(/\/[^/]+$/, ""));
        ws?.entries.push({ directory: item.originalPath, name: item.name, workspaceDigest: "sha256:restored", state: "unlinked", files: { ...item.files }, description: item.description });
        return json({ directory: item.originalPath });
      }
      return unsupported();
    }
    case "GET /skillhub/v1/workspaces/updates": {
      const dir = norm(params.get("directory") ?? "");
      return json({ items: state.updates.filter((u) => !dir || norm(u.directory) === dir).map(({ id, directory, updatedAt, restored }) => ({ id, directory, updatedAt, restored })) });
    }
    case "POST /skillhub/v1/workspaces/updates:restore": {
      const upd = state.updates.find((u) => u.id === body.id || u.directory === body.directory);
      const found = upd ? findEntry(upd.directory) : undefined;
      if (!upd || !found) return fail("Update record not found", 404);
      upd.restored = true;
      Object.assign(found.entry, { files: { ...upd.previousFiles }, versionId: upd.previousVersionId, state: "library_changed" });
      return json({ linked: Boolean(found.entry.skillId), skillId: found.entry.skillId ?? "", skillName: found.entry.name, state: "library_changed" });
    }
    case "GET /skillhub/v1/workspaces/trash": {
      const wsDir = norm(params.get("directory") ?? "");
      return json({ items: state.trash.filter((t) => !wsDir || t.originalPath.startsWith(wsDir)).map(({ files: _, description: __, ...rest }) => rest) });
    }
    case "GET /skillhub/v1/discovery":
      return json({ skills: DISCOVERY_BOARD });
    case "GET /skillhub/v1/discovery:catalog": {
      const kind = params.get("kind") ?? "topics";
      return kind === "official"
        ? json({ title: "Official Publishers", description: "Snapshot of official skill repositories preset for the demo.", items: DISCOVERY_OFFICIAL })
        : json({ title: "Topics", description: "Browse curated skills by common workflows.", items: DISCOVERY_TOPICS });
    }
    case "GET /skillhub/v1/discovery:search": {
      const q = (params.get("query") ?? "").trim().toLowerCase();
      return json({ skills: DISCOVERY_BOARD.filter((i) => i.name.toLowerCase().includes(q) || i.source.toLowerCase().includes(q)) });
    }
    case "GET /skillhub/v1/usage/settings":
      return json({
        enabled: true,
        clients: ["codex", "claude", "gemini", "opencode"],
        lookbackDays: 30,
        lastScannedAt: Math.floor(Date.now() / 1000) - 180,
        totalEvents: 268,
        trackedFiles: 42,
        availableClients: [
          { id: "codex", label: "Codex", supported: true },
          { id: "claude", label: "Claude Code", supported: true },
          { id: "gemini", label: "Gemini CLI", supported: true },
          { id: "opencode", label: "OpenCode", supported: true },
        ],
        exclusions: [],
      });
    case "GET /skillhub/v1/usage/stats":
      return json(buildDemoUsageStats(params));
    case "GET /skillhub/v1/mcp-connection":
      return json({ enabled: true, port: 31105, syncAvailable: false, running: true, token: "demo-token-readonly", supported: false, configStatus: "demo_readonly", connectedClients: [] });
    case "GET /skillhub/v1/mcp-access":
      return json({ metadataWriteEnabled: false });
    case "GET /skillhub/v1/mcp-servers":
      return json({ servers: [{ id: "mcp-demo-docs", name: "Demo Docs Server", transport: "http", url: "https://example.com/mcp", enabled: true, syncedClients: ["codex", "claude"] }] });
    case "GET /skillhub/v1/global-instructions":
      return json({
        content: "# Global Working Conventions (Demo)\n\n- Keep replies concise: lead with the conclusion, then key evidence.\n- Check impacted scope before editing code, and run relevant verification afterward.\n",
        updatedAt: new Date().toISOString(),
        revision: "demo-rev-1",
        sourcePath: "/demo-home/.skillhub/instructions.md",
        targets: [
          { client: "codex", label: "Codex", path: "/demo-home/.codex/AGENTS.md", detected: true, status: "synced" },
          { client: "claude", label: "Claude Code", path: "/demo-home/.claude/CLAUDE.md", detected: true, status: "synced" },
          { client: "gemini", label: "Gemini CLI", path: "/demo-home/.gemini/GEMINI.md", detected: true, status: "outdated" },
        ],
      });
    case "GET /skillhub/v1/project-recommendations":
      return json({ items: [] });
    case "GET /skillhub/v1/project-recommendations:runner-status":
      return json({ available: false, running: false, message: t("demo.unsupported") });
    case "GET /skillhub/v1/proxy/settings":
      return json({ mode: "system", url: "" });
    default:
      return unsupported();
  }
}

const DEMO_WORKSPACE_STORAGE_KEY = "skillhub-demo-workspaces-v1";

function seedDemoWorkspaces() {
  try {
    if (localStorage.getItem(DEMO_WORKSPACE_STORAGE_KEY)) return;
    localStorage.setItem(
      DEMO_WORKSPACE_STORAGE_KEY,
      JSON.stringify({
        selected: "user-agents",
        presetsScanned: false,
        items: [
          { id: "user-agents", name: "Shared Skills", scope: "user", path: "/demo-home/.agents/skills" },
          { id: "demo-acme-web", name: "acme-web", scope: "project", path: "/demo-projects/acme-web", icon: "lucide:code", iconColor: "blue" },
          { id: "demo-docs-site", name: "docs-site", scope: "project", path: "/demo-projects/docs-site", icon: "lucide:book", iconColor: "green" },
        ],
      }),
    );
  } catch {
    // Ignore storage failures.
  }
}

export function resetDemoState() {
  state = createInitialDemoState();
  try {
    localStorage.removeItem(DEMO_WORKSPACE_STORAGE_KEY);
    localStorage.removeItem("skillhub:discovery-catalog:v1");
  } catch {
    // Ignore storage failures.
  }
  window.location.reload();
}

export function installDemo() {
  if (installed) return;
  installed = true;

  seedDemoWorkspaces();
  window.addEventListener("skillhub-demo-reset-request", resetDemoState);

  const nativeFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    try {
      const url = new URL(raw, window.location.origin);
      if (url.pathname.startsWith("/skillhub/v1/")) return handleRequest(url, init);
    } catch {
      // Fall through to native fetch.
    }
    return nativeFetch(input, init);
  };
}
