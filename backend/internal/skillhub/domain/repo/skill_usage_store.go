package repo

import "context"

type UsageExclusion struct {
	WorkspacePath  string `json:"workspacePath"`
	WorkspaceScope string `json:"workspaceScope"`
}

type UsageSettingsRecord struct {
	Exclusions    []UsageExclusion
	Enabled       bool
	Clients       []string
	LookbackDays  int32
	LastScannedAt int64
	LastScanError string
}

type UsageCursorRecord struct {
	ID                string
	Client            string
	FilePath          string
	FileMtime         int64
	FileSize          int64
	ByteOffset        int64
	SessionID         string
	ActiveProjectPath string
	ActiveModel       string
	ActiveEffort      string
	ActiveSource      string
}

type UsageEventRecord struct {
	ProjectPath    string
	ID             string
	SkillID        string
	SkillName      string
	Client         string
	SessionID      string
	WorkspaceScope string
	WorkspacePath  string
	WorkspaceLabel string
	SkillFilePath  string
	OccurredAt     int64
	DayKey         string
	Model          string
	Effort         string
	Source         string
}

type UsageEventQuery struct {
	StartUnix      int64
	EndUnix        int64
	WorkspacePath  string
	WorkspaceScope string
}

type UsageWorkspaceSummary struct {
	WorkspacePath  string
	WorkspaceScope string
	WorkspaceLabel string
	Calls          int64
}

const UsageEventIDPrefix = "v2:"

type UsageStore interface {
	GetSettings(ctx context.Context) (UsageSettingsRecord, error)
	SaveSettings(ctx context.Context, record UsageSettingsRecord) error
	ListCursors(ctx context.Context) ([]UsageCursorRecord, error)
	HasLegacyEvents(ctx context.Context, clients []string) (bool, error)
	SaveScan(ctx context.Context, settings UsageSettingsRecord, events []UsageEventRecord, cursors []UsageCursorRecord, rebuild bool) (int, error)
	ListEvents(ctx context.Context, query UsageEventQuery) ([]UsageEventRecord, error)
	ListWorkspaceSummary(ctx context.Context) ([]UsageWorkspaceSummary, error)
	StatsMeta(ctx context.Context) (totalEvents int64, trackedFiles int64, err error)
	ListWorkspaceLinks(ctx context.Context) ([]WorkspaceLink, error)
	DeleteWorkspaceEvents(ctx context.Context, path, scope string) (int64, error)
	ClearAll(ctx context.Context) error
}

// UsageScopePriority 定义工作区归属合并优先级（project > user > unknown）。
func UsageScopePriority(scope string) int {
	switch scope {
	case "project":
		return 3
	case "user":
		return 2
	default:
		return 1
	}
}
