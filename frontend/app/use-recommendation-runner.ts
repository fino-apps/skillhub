import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  cancelProjectRecommendation,
  getRecommendationRunnerStatus,
  startProjectRecommendation,
} from "@/generated/api-client";
import { normalizeProjectPath } from "./recommendation-prompt";

export type RecommendationAgent = {
  id: string;
  label: string;
  binaryPath?: string;
};

export type RecommendationTask = {
  projectPath: string;
  agent: string;
  status: "running" | "succeeded" | "failed" | "cancelled";
  recommendationId?: string;
  error?: string;
  startedAt?: string;
  finishedAt?: string;
};

type RunnerStatusResponse = {
  availableAgents?: RecommendationAgent[];
  mcpRunning?: boolean;
  tasks?: RecommendationTask[];
  promptTemplate?: string;
};

let cachedPromptTemplate = "";
let pendingPromptTemplate: Promise<string> | null = null;

function loadPromptTemplate(): Promise<string> {
  if (cachedPromptTemplate) return Promise.resolve(cachedPromptTemplate);
  if (pendingPromptTemplate) return pendingPromptTemplate;

  pendingPromptTemplate = getRecommendationRunnerStatus<RunnerStatusResponse>({})
    .then((res) => {
      const template = res.promptTemplate?.trim() || "";
      if (template) cachedPromptTemplate = template;
      return cachedPromptTemplate;
    })
    .catch(() => "")
    .finally(() => {
      pendingPromptTemplate = null;
    });

  return pendingPromptTemplate;
}

export function useRecommendationPrompt() {
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [template, setTemplate] = useState(cachedPromptTemplate);

  useEffect(() => {
    if (template) return;
    let active = true;
    void loadPromptTemplate().then((loaded) => {
      if (!active) return;
      setFailed(!loaded);
      setTemplate(loaded);
    });
    return () => {
      active = false;
    };
  }, [template, attempt]);

  function retry() {
    setFailed(false);
    setAttempt((value) => value + 1);
  }

  return { template, failed, retry };
}

const AGENT_STORAGE_KEY = "skillhub-recommendation-agent";

function readPreferredAgent(): string {
  try {
    return localStorage.getItem(AGENT_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

export function formatAgentLabel(id: string, agents: RecommendationAgent[] = []): string {
  const found = agents.find((item) => item.id === id);
  if (found) return found.label;
  if (id === "claude") return "Claude Code";
  if (id === "codex") return "Codex";
  if (id === "gemini") return "Gemini CLI";
  return id || "AI Agent";
}

export function useRecommendationRunner(onSucceeded?: (task: RecommendationTask) => void) {
  const [availableAgents, setAvailableAgents] = useState<RecommendationAgent[]>([]);
  const [mcpRunning, setMcpRunning] = useState(false);
  const [tasks, setTasks] = useState<RecommendationTask[]>([]);
  const [preferredAgent, setPreferredAgentState] = useState(readPreferredAgent);

  const onSucceededRef = useRef(onSucceeded);
  onSucceededRef.current = onSucceeded;
  const runningProjectsRef = useRef<Set<string>>(new Set());

  const setPreferredAgent = useCallback((agentId: string) => {
    setPreferredAgentState(agentId);
    try {
      if (agentId) localStorage.setItem(AGENT_STORAGE_KEY, agentId);
      else localStorage.removeItem(AGENT_STORAGE_KEY);
    } catch {
      // Ignore storage failures in restricted environments.
    }
  }, []);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await getRecommendationRunnerStatus<RunnerStatusResponse>({}, { signal });
      if (signal?.aborted) return;
      const nextAgents = res.availableAgents ?? [];
      const nextTasks = res.tasks ?? [];
      setAvailableAgents(nextAgents);
      setMcpRunning(Boolean(res.mcpRunning));
      setTasks(nextTasks);

      const previouslyRunning = runningProjectsRef.current;
      const nowRunning = new Set<string>();
      for (const task of nextTasks) {
        const key = normalizeProjectPath(task.projectPath);
        if (task.status === "running") {
          nowRunning.add(key);
        } else if (task.status === "succeeded" && previouslyRunning.has(key)) {
          onSucceededRef.current?.(task);
        }
      }
      runningProjectsRef.current = nowRunning;
    } catch {
      // Non-fatal: manual prompt fallback remains available.
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => controller.abort();
  }, [refresh]);

  const hasRunning = useMemo(() => tasks.some((task) => task.status === "running"), [tasks]);

  useEffect(() => {
    if (!hasRunning) return;
    const controller = new AbortController();
    let timer: number;
    const poll = async () => {
      if (!document.hidden) await refresh(controller.signal);
      if (!controller.signal.aborted) timer = window.setTimeout(poll, 2000);
    };
    timer = window.setTimeout(poll, 2000);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [hasRunning, refresh]);

  const selectedAgent = useMemo(() => {
    if (preferredAgent && availableAgents.some((item) => item.id === preferredAgent)) {
      return preferredAgent;
    }
    return availableAgents[0]?.id || "";
  }, [preferredAgent, availableAgents]);

  const taskFor = useCallback((projectPath?: string): RecommendationTask | undefined => {
    const normalized = normalizeProjectPath(projectPath || "");
    if (!normalized) return undefined;
    return tasks.find((task) => normalizeProjectPath(task.projectPath) === normalized);
  }, [tasks]);

  const start = useCallback(async (projectPath: string, agent?: string) => {
    const normalized = normalizeProjectPath(projectPath);
    const task = await startProjectRecommendation<RecommendationTask>({
      projectPath: normalized,
      agent: agent || selectedAgent || undefined,
    });
    runningProjectsRef.current.add(normalized);
    setTasks((previous) => {
      const others = previous.filter((item) => normalizeProjectPath(item.projectPath) !== normalized);
      return [task, ...others];
    });
    return task;
  }, [selectedAgent]);

  const cancel = useCallback(async (projectPath: string) => {
    const normalized = normalizeProjectPath(projectPath);
    await cancelProjectRecommendation({ projectPath: normalized });
    await refresh();
  }, [refresh]);

  return {
    availableAgents,
    canAutoRun: availableAgents.length > 0,
    mcpRunning,
    tasks,
    hasRunning,
    selectedAgent,
    setPreferredAgent,
    taskFor,
    start,
    cancel,
    refresh,
  };
}
