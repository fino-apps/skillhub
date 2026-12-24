package app

import (
	"errors"
	"testing"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/app/mapper"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	nhttp "github.com/fino-io/gokit/transport/http"
	"github.com/stretchr/testify/require"
)

func TestInvalidBackupSnapshotMessage(t *testing.T) {
	err := failure(&service.InvalidBackupSnapshot{
		VersionID: model.SkillVersionID("example-version"),
	})
	require.Equal(t, "bad request,版本 example-version 的快照无效，请先修复", nhttp.CoreErrorFromError(err).GetMessage())
}

func TestGitHubCheckoutErrorShowsStageWithoutCommandOutput(t *testing.T) {
	err := failure(&service.GitHubCheckoutError{
		Stage: "检出版本",
		Hint:  "仓库需要 Git LFS，请安装并配置 Git LFS 后重试",
		Err:   errors.New("sensitive git output"),
	})
	msg := nhttp.CoreErrorFromError(err).GetMessage()
	require.Contains(t, msg, "检出版本失败")
	require.Contains(t, msg, "Git LFS")
	require.NotContains(t, msg, "sensitive git output")
}

func TestGitHubLFSImportFailureIsActionable(t *testing.T) {
	result := mapper.ToImportSkillResponse(&service.ImportResult{
		Failures: []service.ImportFailure{{
			Path: "skills/example",
			Err:  &service.LFSPointerError{Path: "asset.bin"},
		}},
	}, failureMessage)
	require.Len(t, result.Failures, 1)
	require.Contains(t, result.Failures[0].Message, "Git LFS")
	require.Contains(t, result.Failures[0].Message, "获取完整文件")
}

func TestWorkspaceOperationErrorShowsSafeMessage(t *testing.T) {
	err := failure(&service.WorkspaceOperationError{
		Message: "目标目录已存在：/tmp/example",
		Err:     service.ErrInvalid,
	})
	require.Contains(t, nhttp.CoreErrorFromError(err).GetMessage(), "目标目录已存在：/tmp/example")

	err = failure(&service.WorkspaceOperationError{
		Message: "原目录保存在 /tmp/recovery",
		Err:     errors.New("private database details"),
	})
	msg := nhttp.CoreErrorFromError(err).GetMessage()
	require.Contains(t, msg, "原目录保存在 /tmp/recovery")
	require.NotContains(t, msg, "private database details")
}
