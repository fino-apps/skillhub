import { useEffect, useState } from "react";
import { getSkillUsageSettings, getSkillUsageStats } from "@/generated/api-client";
import { workspaceProjectRoot } from "./recommendation-prompt";
import type { UsageSettingsData } from "./usage-settings";
import { findUserPreset } from "./workspace-presets";
import type { Workspace } from "./workspace-state";

export function useWorkspaceUsage(workspace: Workspace, revision: number) {
  const workspacePath = workspace.scope === "project" ? workspaceProjectRoot(workspace.path) : workspace.path;
  const [usage, setUsage] = useState<{ hint: string; times: Map<string, number> }>();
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
      getSkillUsageStats<{ enabled?: boolean; lastScannedAt?: number; lastScanError?: string; ranking?: { skillId?: string; skillName?: string; lastUsedAt?: number }[] }>(
        { days: 30, workspacePath, workspaceScope: workspace.scope }, options,
      ),
      getSkillUsageSettings<Partial<UsageSettingsData>>({}, options),
    ]).then(([stats, settings]) => {
      if (controller.signal.aborted) return;
      const excluded = settings.exclusions?.some((item) => item.workspaceScope === workspace.scope && item.workspacePath === workspacePath);
      const hint = !stats.enabled ? "统计已关闭" : excluded ? "此位置已排除"
        : !settings.clients?.length || (preset && !settings.clients.includes(preset)) ? "助手未纳入统计"
        : stats.lastScanError ? "上次读取异常" : !stats.lastScannedAt ? "尚未读取记录"
        : !settings.trackedFiles ? "未找到会话记录" : "";
      const times = new Map<string, number>();
      for (const item of stats.ranking ?? []) {
        const key = item.skillId || item.skillName?.trim().toLowerCase();
        if (key && item.lastUsedAt) times.set(key, item.lastUsedAt);
      }
      setUsage({ hint, times });
    }).catch(() => {
      if (!controller.signal.aborted) setUsage({ hint: "统计暂不可用", times: new Map() });
    });
    return () => controller.abort();
  }, [workspacePath, workspace.scope, preset, revision, usageRevision]);

  return { usage, workspacePath };
}
