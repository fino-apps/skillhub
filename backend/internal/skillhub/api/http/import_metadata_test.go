package http

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"

	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
	"github.com/stretchr/testify/require"
	"google.golang.org/protobuf/proto"
)

func TestDecodeImportMetadata(t *testing.T) {
	body := `{"skillPaths":["skill"],"metadata":{"category":"Docs","tags":["writing"],"purpose":"help","notes":"note","upstreamUrl":"https://example.com","upstreamName":"Example"}}`
	want := &pb.ImportMetadata{
		Category:     "Docs",
		Tags:         []string{"writing"},
		Purpose:      "help",
		Notes:        "note",
		UpstreamUrl:  "https://example.com",
		UpstreamName: "Example",
	}
	request := httptest.NewRequest("POST", "/", strings.NewReader(body))
	decoded, err := DecodeHTTPImportSkillRequest(context.Background(), request)
	require.NoError(t, err)
	require.True(t, proto.Equal(want, decoded.(*pb.ImportSkillRequest).GetMetadata()))

	request = httptest.NewRequest("POST", "/", strings.NewReader(body))
	decoded, err = DecodeHTTPCommitUploadRequest(context.Background(), request)
	require.NoError(t, err)
	require.True(t, proto.Equal(want, decoded.(*pb.CommitUploadRequest).GetMetadata()))
}
