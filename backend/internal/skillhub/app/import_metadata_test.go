package app

import (
	"testing"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
	"github.com/stretchr/testify/require"
)

func TestImportMetadataMapping(t *testing.T) {
	input := &pb.ImportMetadata{
		Category:     "Docs",
		Tags:         []string{"writing"},
		Purpose:      "help",
		Notes:        "note",
		UpstreamUrl:  "https://example.com",
		UpstreamName: "Example",
	}
	require.Equal(t, service.Metadata{
		Category:     "Docs",
		Tags:         []string{"writing"},
		Purpose:      "help",
		Notes:        "note",
		UpstreamURL:  "https://example.com",
		UpstreamName: "Example",
	}, importMetadata(input))
	require.Equal(t, service.Metadata{}, importMetadata(nil))
}
