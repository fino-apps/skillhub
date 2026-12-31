import { t } from "@/i18n";

const CLIENTS = [
  { key: "codex", label: "Codex", weight: 42 },
  { key: "claude", label: "Claude Code", weight: 31 },
  { key: "gemini", label: "Gemini CLI", weight: 16 },
  { key: "opencode", label: "OpenCode", weight: 11 },
];

const getProjects = () => [
  { key: "/demo-projects/acme-web", label: "acme-web", weight: 52 },
  { key: "/demo-projects/docs-site", label: "docs-site", weight: 28 },
  { key: "", label: t("remaining.user"), weight: 20 },
];

const SKILLS = [
  { key: "sk-code-review", label: "code-review", weight: 28 },
  { key: "sk-pptx", label: "pptx", weight: 22 },
  { key: "sk-frontend-design", label: "frontend-design", weight: 19 },
  { key: "sk-pdf", label: "pdf", weight: 15 },
  { key: "sk-weekly-report", label: "weekly-report", weight: 10 },
  { key: "sk-xlsx", label: "xlsx", weight: 6 },
];

const pct = (part: number, total: number) => (total > 0 ? Math.round((part / total) * 1000) / 10 : 0);

function splitTotal<T extends { weight: number }>(total: number, items: T[]): number[] {
  const sumWeight = items.reduce((sum, item) => sum + item.weight, 0);
  const raw = items.map((item) => (total * item.weight) / sumWeight);
  const counts = raw.map((val) => Math.floor(val));
  let remainder = total - counts.reduce((sum, n) => sum + n, 0);
  const order = raw
    .map((val, idx) => ({ idx, frac: val - counts[idx] }))
    .sort((a, b) => b.frac - a.frac);
  for (let i = 0; i < remainder; i += 1) counts[order[i % order.length].idx] += 1;
  return counts;
}

export function buildDemoUsageStats(params: URLSearchParams) {
  const days = Math.max(1, Math.min(30, Number(params.get("days")) || 30));
  const offset = Math.max(0, Number(params.get("offset")) || 0);
  const groupBy = params.get("groupBy") || "client";
  const workspacePath = params.get("workspacePath") || "";
  const workspaceScope = params.get("workspaceScope") || "";

  const now = new Date();
  const allProjects = getProjects();
  const projects = workspaceScope === "project" && workspacePath
    ? allProjects.filter((project) => project.key === workspacePath)
    : allProjects;
  const scopedProjects = projects.length ? projects : [{ key: workspacePath, label: workspacePath.split("/").pop() || t("workspace.usage.unknownProject"), weight: 1 }];
  const pool = groupBy === "project" ? scopedProjects : groupBy === "skill" ? SKILLS : CLIENTS;
  const scale = (workspacePath || workspaceScope ? 0.45 : 1) * Math.max(0.5, 1 - offset * 0.12);
  const totals = new Map<string, number>();
  let totalCalls = 0;

  const daily = Array.from({ length: days }, (_, idx) => {
    const i = days - 1 - idx + offset * days;
    const d = new Date(now.getTime() - i * 86_400_000);
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const weekend = d.getDay() === 0 || d.getDay() === 6;
    const dayTotal = Math.max(1, Math.round(((weekend ? 4 : 11) + ((i * 7 + 3) % 9)) * scale));
    const counts = splitTotal(dayTotal, pool);

    const segments = pool.map((item, sIdx) => {
      const calls = counts[sIdx];
      totals.set(item.key, (totals.get(item.key) ?? 0) + calls);
      return { key: item.key, label: item.label, calls };
    });

    totalCalls += dayTotal;
    return { dayKey: `${d.getFullYear()}-${mm}-${dd}`, label: `${mm}-${dd}`, totalCalls: dayTotal, segments };
  });

  const seriesLegend = pool.map((item) => {
    const calls = totals.get(item.key) ?? 0;
    return { key: item.key, label: item.label, calls, percentage: pct(calls, totalCalls) };
  });

  const skillCounts = splitTotal(totalCalls, SKILLS);
  const ranking = SKILLS.map((item, idx) => {
    const calls = skillCounts[idx];
    const clientCounts = splitTotal(calls, CLIENTS);
    const projectCounts = splitTotal(calls, scopedProjects);
    return {
      skillId: item.key,
      skillName: item.label,
      skillFilePath: `/demo-home/.codex/skills/${item.label}/SKILL.md`,
      calls,
      percentage: pct(calls, totalCalls),
      lastUsedAt: Math.floor((now.getTime() - (idx * 4 + offset * 24) * 3_600_000) / 1000),
      byClient: CLIENTS.map((c, cIdx) => ({ key: c.key, label: c.label, calls: clientCounts[cIdx], percentage: pct(clientCounts[cIdx], calls) })),
      byProject: scopedProjects.map((p, pIdx) => ({ key: p.key ? "project:" + p.key : "unknown", label: p.label, calls: projectCounts[pIdx], percentage: pct(projectCounts[pIdx], calls) })),
    };
  });

  const wsCounts = splitTotal(totalCalls, scopedProjects);
  return {
    enabled: true,
    lastScannedAt: Math.floor(Date.now() / 1000) - 180,
    lastScanError: "",
    rangeStart: daily[0]?.dayKey ?? "",
    rangeEnd: daily[daily.length - 1]?.dayKey ?? "",
    totalCalls,
    groupBy,
    seriesLegend,
    daily,
    ranking,
    workspaces: scopedProjects.map((p, idx) => ({
      workspacePath: p.key,
      workspaceScope: p.key ? "project" : "user",
      label: p.label,
      calls: wsCounts[idx],
    })),
  };
}
