package app

type McpConfigChecker interface {
	CheckSkillhub(client, directory, url, token string) string
}
