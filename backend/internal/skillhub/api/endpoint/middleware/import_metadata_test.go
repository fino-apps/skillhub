package middleware

import (
	"strings"
	"testing"

	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
	"github.com/stretchr/testify/require"
)

func TestImportMetadataValidation(t *testing.T) {
	metadata := &pb.ImportMetadata{Category: strings.Repeat("x", 129)}
	github := &pb.ImportSkillRequest{
		SkillPaths: []string{"skill"},
		Metadata:   metadata,
	}
	upload := &pb.CommitUploadRequest{
		UploadId:   "01900000-0000-7000-8000-000000000001",
		SkillPaths: []string{"skill"},
		Metadata:   metadata,
	}
	require.Error(t, validateImportSkillRequest(github))
	require.Error(t, validateCommitUploadRequest(upload))
	metadata.Category = "Docs"
	require.NoError(t, validateImportSkillRequest(github))
	require.NoError(t, validateCommitUploadRequest(upload))
}
