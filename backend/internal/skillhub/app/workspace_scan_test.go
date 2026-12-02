package app

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
	"github.com/stretchr/testify/require"
)

func TestScanProjectMissingDirectory(t *testing.T) {
	server := NewService(ServiceDeps{})
	root := t.TempDir()
	missing := filepath.Join(root, "missing", ".agents", "skills")
	result, err := server.ScanProject(context.Background(), &pb.ScanProjectRequest{ProjectPath: missing})
	require.NoError(t, err)
	require.Empty(t, result.GetSkills())
	_, err = os.Stat(missing)
	require.True(t, os.IsNotExist(err))
	file := filepath.Join(root, "file")
	require.NoError(t, os.WriteFile(file, []byte("x"), 0600))
	_, err = server.ScanProject(context.Background(), &pb.ScanProjectRequest{ProjectPath: file})
	require.Error(t, err)
}
