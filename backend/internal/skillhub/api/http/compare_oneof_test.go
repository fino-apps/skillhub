package http

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"

	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
	"github.com/stretchr/testify/require"
)

func TestDecodeCompareSource(t *testing.T) {
	request := httptest.NewRequest("POST", "/", strings.NewReader(`{"left":{"currentSkillId":"skill"},"right":{"versionId":"version"}}`))
	decoded, err := DecodeHTTPCompareSkillsRequest(context.Background(), request)
	require.NoError(t, err)
	compare := decoded.(*pb.CompareSkillsRequest)
	require.Equal(t, "skill", compare.GetLeft().GetCurrentSkillId())
	require.Equal(t, "version", compare.GetRight().GetVersionId())
	request = httptest.NewRequest("POST", "/", strings.NewReader(`{"left":{"localPath":"/tmp/skill"},"right":{"github":{"repositoryUrl":"https://github.com/example/skills","skillPath":"docs","ref":"main"}}}`))
	decoded, err = DecodeHTTPCompareSkillsRequest(context.Background(), request)
	require.NoError(t, err)
	compare = decoded.(*pb.CompareSkillsRequest)
	require.Equal(t, "/tmp/skill", compare.GetLeft().GetLocalPath())
	require.Equal(t, "https://github.com/example/skills", compare.GetRight().GetGithub().GetRepositoryUrl())
	require.Equal(t, "docs", compare.GetRight().GetGithub().GetSkillPath())
	require.Equal(t, "main", compare.GetRight().GetGithub().GetRef())
	request = httptest.NewRequest("POST", "/", strings.NewReader(`{"left":{"currentSkillId":"skill","localPath":"/tmp/skill"},"right":{"versionId":"version"}}`))
	_, err = DecodeHTTPCompareSkillsRequest(context.Background(), request)
	require.Error(t, err)
}
