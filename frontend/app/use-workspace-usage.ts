import { useEffect, useState } from "react";
import { getSkillUsageSettings, getSkillUsageStats } from "@/generated/api-client";
import { projectRootOf } from "./recommendation-prompt";
import type { UsageSettingsData } from "./usage-settings";
import { findUserPreset } from "./workspace-presets";
import type { Workspace } from "./workspace-state";

type UsageRank = {
  skillId?: string;
  skillName?: string;
  lastUsedAt?: number;
  calls: number;
  byProject?: { key: string; label: string; calls: number }[];
};

function summarizeUsage(item: UsageRank) {
  const projects = (item.byProject ?? []).map(({ key, calls }) => ({
    path: key.startsWith("project:") ? key.slice("project:".length) : "",
    calls,
  }));
  const projectCount = projects.filter(({ path }) => path).length;
  return { lastUsedAt: item.lastUsedAt, calls: item.calls, projects, projectCount };
}

type UsageRecord = ReturnType<typeof summarizeUsage>;
export type WorkspaceUsageReason = "disabled" | "excluded" | "untracked" | "error" | "not_scanned" | "no_logs" | "unavailable";

export function useWorkspaceUsage(workspace: Workspace, revision: number) {
  const workspacePath = workspace.scope === "project" ? projectRootOf(workspace) : workspace.path;
  const [usage, setUsage] = useState<{ hint: string; reason?: WorkspaceUsageReason; records: Map<string, UsageRecord> }>();
  const [usageRevision, setUsageRevision] = useState(0);
  const preset = workspace.scope === "user" ? findUserPreset(workspace)?.id : undefined;
  useEffect(() => {
    const reload = () => setUsageRevision((value) => value + 1);
    window.addEventListener("skillhub-usage-changed", reload);
    return () => window.removeEventListener("skillhub-usage-changed", reload);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    setUsage(undefined);
    if (!workspacePath) return;
    void Promise.all([
      getSkillUsageStats<{ enabled?: boolean; lastScannedAt?: number; lastScanError?: string; ranking?: UsageRank[] }>(
        { days: 30, workspacePath, workspaceScope: workspace.scope }, options,
      ),
      getSkillUsageSettings<Partial<UsageSettingsData>>({}, options),
    ]).then(([stats, settings]) => {
      if (controller.signal.aborted) return;
      const excluded = settings.exclusions?.some((item) => item.workspaceScope === workspace.scope && item.workspacePath === workspacePath);
      let reason: WorkspaceUsageReason | undefined;
      let hint = "";
      if (!stats.enabled) {
        reason = "disabled";
        hint = "统计已关闭";
      } else if (excluded) {
        reason = "excluded";
        hint = "此位置已排除";
      } else if (!settings.clients?.length || (preset && !settings.clients.includes(preset))) {
        reason = "untracked";
        hint = "助手未纳入统计";
      } else if (stats.lastScanError) {
        reason = "error";
        hint = "上次读取异常";
      } else if (!stats.lastScannedAt) {
        reason = "not_scanned";
        hint = "尚未读取记录";
      } else if (!settings.trackedFiles) {
        reason = "no_logs";
        hint = "未找到会话记录";
      }
      const records = new Map<string, UsageRecord>();
      for (const item of stats.ranking ?? []) {
        const key = item.skillId || item.skillName?.trim().toLowerCase();
        if (key && item.lastUsedAt) records.set(key, summarizeUsage(item));
      }
      setUsage({ hint, reason, records });
    }).catch(() => {
      if (!controller.signal.aborted) setUsage({ hint: "统计暂不可用", reason: "unavailable", records: new Map() });
    });
    return () => controller.abort();
  }, [workspacePath, workspace.scope, preset, revision, usageRevision]);

  return { usage, workspacePath };
}
