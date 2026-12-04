export type GitHubSettings = { enabled: boolean; intervalHours: number; autoSave: boolean };

// Proto JSON omits false values; normalize them before using them as form data.
export function normalizeGitHubSettings(value: Partial<GitHubSettings>): GitHubSettings {
  return { enabled: !!value.enabled, intervalHours: value.intervalHours || 24, autoSave: !!value.autoSave };
}
