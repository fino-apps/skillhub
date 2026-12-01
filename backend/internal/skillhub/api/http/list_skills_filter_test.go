package http

import (
	"context"
	"net/http/httptest"
	"testing"

	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
	"github.com/stretchr/testify/require"
)

func TestDecodeListSkillsMultipleFilters(t *testing.T) {
	request := httptest.NewRequest("GET", "/skillhub/v1/skills?sourceKeys=one&sourceKeys=two&categories=Docs&categories=&categories=~&tags=writing&tags=", nil)
	decoded, err := DecodeHTTPListSkillsRequest(context.Background(), request)
	require.NoError(t, err)
	filter := decoded.(*pb.ListSkillsRequest)
	require.Equal(t, []string{"one", "two"}, filter.GetSourceKeys())
	require.Equal(t, []string{"Docs", "", "~"}, filter.GetCategories())
	require.Equal(t, []string{"writing", ""}, filter.GetTags())

	emptyRequest := httptest.NewRequest("GET", "/skillhub/v1/skills?categories=&tags=", nil)
	decoded, err = DecodeHTTPListSkillsRequest(context.Background(), emptyRequest)
	require.NoError(t, err)
	emptyFilter := decoded.(*pb.ListSkillsRequest)
	require.Equal(t, []string{""}, emptyFilter.GetCategories())
	require.Equal(t, []string{""}, emptyFilter.GetTags())
}
