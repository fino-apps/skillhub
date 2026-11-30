package http

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"

	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
	"github.com/stretchr/testify/require"
)

func TestDecodePreviewImportNestedScan(t *testing.T) {
	request := httptest.NewRequest("POST", "/skillhub/v1/imports:preview", strings.NewReader(`{"source":{"repositoryUrl":"https://github.com/example/skills"},"scanNested":true}`))
	decoded, err := DecodeHTTPPreviewImportRequest(context.Background(), request)
	require.NoError(t, err)
	preview := decoded.(*pb.PreviewImportRequest)
	require.True(t, preview.GetScanNested())
	require.Equal(t, "https://github.com/example/skills", preview.GetSource().GetRepositoryUrl())
}
