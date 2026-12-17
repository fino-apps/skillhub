package app

import "github.com/fino-apps/skillhub/backend/internal/skillhub/infra/mcpconfig"

type McpConfigChecker interface {
	CheckSkillhub(client, directory, url, token string) string
	PreviewSkillhub(client, directory, url, token string) mcpconfig.SkillhubConfigPreview
	ApplySkillhub(client, directory, url, token string) (mcpconfig.SkillhubConfigApplyResult, error)
}
