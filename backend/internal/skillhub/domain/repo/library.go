package repo

import (
	"context"
	"errors"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
)

var (
	ErrNotFound  = errors.New("library entry not found")
	ErrPageToken = errors.New("invalid pagination token")
)

type SkillFilter struct {
	Keyword    string
	SourceKeys []string
	Categories []string
	Tags       []string
	HasUpdate  bool
	OnlyIDs    bool
	IDs        []string
}

type SourceOption struct {
	Key   string
	Label string
}

type Facets struct {
	Categories    []string
	Tags          []string
	SourceOptions []SourceOption
}

type WorkspaceLink struct {
	ID         string
	Directory  string
	SkillID    string
	BaseDigest string
}

type Library interface {
	GitHubUpdateSettings(context.Context) (model.GitHubUpdateSettingsSnapshot, error)
	PutGitHubUpdateSettings(context.Context, model.GitHubUpdateSettingsSnapshot) error
	ProxySettings(context.Context) (model.ProxySettingsSnapshot, error)
	PutProxySettings(context.Context, model.ProxySettingsSnapshot) error
	GitHubUpdateEntry(context.Context, string) (model.GitHubUpdateEntrySnapshot, error)
	PutGitHubUpdateEntry(context.Context, model.GitHubUpdateEntrySnapshot) error
	GitHubUpdateCandidateIDs(context.Context) ([]string, error)
	WorkspaceLink(context.Context, string) (WorkspaceLink, error)
	PutWorkspaceLink(context.Context, WorkspaceLink) error
	DeleteWorkspaceLink(context.Context, string) error
	Transaction(context.Context, func(LibraryTx) error) error
	CountSkills(context.Context, SkillFilter) (int64, error)
	Skills(context.Context, SkillFilter, int, string) ([]model.SkillSnapshot, string, error)
	Versions(context.Context, string, int, string) ([]model.SkillVersionSnapshot, string, error)
	Skill(context.Context, string) (model.SkillSnapshot, error)
	Version(context.Context, string, string) (model.SkillVersionSnapshot, error)
	Tags(context.Context, []string) (map[string][]string, error)
	DefaultVersions(context.Context, []string) ([]model.SkillVersionSnapshot, error)
	Facets(context.Context) (Facets, error)
}

type SourceAlias struct {
	SkillID   string
	SourceKey string
}

type GitHubUpdatePolicy struct {
	SkillID   string
	Policy    string
	SourceRef string
}

type LibraryData struct {
	Skills               []model.SkillSnapshot
	Tags                 []model.SkillTagSnapshot
	Versions             []model.SkillVersionSnapshot
	Aliases              []SourceAlias        `json:",omitempty"`
	GitHubUpdatePolicies []GitHubUpdatePolicy `json:",omitempty"`
}

type LibraryTx interface {
	McpWriteEnabled() (bool, error)
	SetMcpWriteEnabled(bool) error
	BackupData() (LibraryData, error)
	CreateGitHubUpdatePolicy(GitHubUpdatePolicy) error
	WorkspaceLinks() ([]WorkspaceLink, error)
	CreateWorkspaceLinkIfAbsent(WorkspaceLink) error
	SkillVersions(skill string) ([]model.SkillVersionSnapshot, error)
	SkillTags(skill string) ([]string, error)
	MoveVersion(model.SkillVersionSnapshot) error
	MoveSourceAliases(source, target string) error
	CreateSourceAlias(SourceAlias) error
	CreateTag(model.SkillTagSnapshot) error
	Skill(id string) (model.SkillSnapshot, error)
	SkillBySource(key string) (model.SkillSnapshot, error)
	SkillNameConflict(name, excludeID string) (bool, error)
	Version(skill, id string) (model.SkillVersionSnapshot, error)
	MatchingVersion(skill, commit, digest string) (model.SkillVersionSnapshot, error)
	CreateSkill(model.SkillSnapshot) error
	CreateVersion(model.SkillVersionSnapshot) error
	UpdateSkill(model.SkillSnapshot, ...string) error
	ChangeTags(skill string, clear bool, add, remove []string) error
	DeleteVersion(model.SkillVersionSnapshot) error
	DeleteSkill(model.SkillSnapshot) ([]string, error)
}
