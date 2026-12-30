package app

import (
	"context"
	"errors"
	"testing"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/app/mapper"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/infra/i18n"
	"github.com/fino-apps/skillhub/backend/pkg/errcode"
	localemw "github.com/fino-io/gokit/middleware/locale"
	nhttp "github.com/fino-io/gokit/transport/http"
	"github.com/stretchr/testify/require"
)

func TestInvalidBackupSnapshotMessage(t *testing.T) {
	err := failure(&service.InvalidBackupSnapshot{
		VersionID: model.SkillVersionID("example-version"),
	})
	require.True(t, errcode.IsInvalidBackupSnapshot(err))

	zhCtx := localemw.WithLocale(context.Background(), "zh-CN")
	enCtx := localemw.WithLocale(context.Background(), "en-US")
	require.Equal(t, "版本 example-version 的快照无效，请先修复", i18n.ResolveErrorMessage(zhCtx, err, err.Error()))
	require.Equal(t, "Snapshot for version example-version is invalid. Please repair it first.", i18n.ResolveErrorMessage(enCtx, err, err.Error()))
}

func TestGitHubCheckoutErrorShowsStageWithoutCommandOutput(t *testing.T) {
	err := failure(&service.GitHubCheckoutError{
		Stage: "检出版本",
		Hint:  "仓库需要 Git LFS，请安装并配置 Git LFS 后重试",
		Err:   errors.New("sensitive git output"),
	})
	require.True(t, errcode.IsGitHubCheckoutFailed(err))

	zhCtx := localemw.WithLocale(context.Background(), "zh-CN")
	msg := i18n.ResolveErrorMessage(zhCtx, err, err.Error())
	require.Contains(t, msg, "检出版本失败")
	require.Contains(t, msg, "Git LFS")
	require.NotContains(t, msg, "sensitive git output")
}

func TestGitHubLFSImportFailureIsActionable(t *testing.T) {
	err := failure(&service.LFSPointerError{Path: "asset.bin"})
	require.True(t, errcode.IsLFSPointerDetected(err))

	result := mapper.ToImportSkillResponse(&service.ImportResult{
		Failures: []service.ImportFailure{{
			Path: "skills/example",
			Err:  &service.LFSPointerError{Path: "asset.bin"},
		}},
	}, failureMessage)
	require.Len(t, result.Failures, 1)
	require.Contains(t, result.Failures[0].Message, "Git LFS")
	require.Contains(t, result.Failures[0].Message, "asset.bin")
}

func TestUsageRebuildRequiredErrorCode(t *testing.T) {
	err := failure(service.ErrUsageRebuildRequired)
	require.True(t, errcode.IsUsageRebuildRequired(err))

	zhCtx := localemw.WithLocale(context.Background(), "zh-CN")
	enCtx := localemw.WithLocale(context.Background(), "en-US")
	require.Equal(t, "所选助手有旧版统计，请在统计设置中手动重建历史统计", i18n.ResolveErrorMessage(zhCtx, err, err.Error()))
	require.Equal(t, "Selected assistants have legacy usage records. Rebuild usage history in Usage Settings.", i18n.ResolveErrorMessage(enCtx, err, err.Error()))
}

func TestWorkspaceOperationErrorShowsSafeMessage(t *testing.T) {
	err := failure(&service.WorkspaceOperationError{
		Message: "目标目录已存在：/tmp/example",
		Err:     service.ErrInvalid,
	})
	require.Contains(t, nhttp.CoreErrorFromError(err).GetMessage(), "目标目录已存在：/tmp/example")

	err = failure(&service.WorkspaceOperationError{
		Code:    service.WorkspaceErrTargetExists,
		Params:  map[string]string{"dir": "/tmp/example"},
		Message: "目标目录已存在：/tmp/example",
		Err:     service.ErrInvalid,
	})
	require.True(t, errcode.IsWorkspaceTargetExists(err))
	zhCtx := localemw.WithLocale(context.Background(), "zh-CN")
	enCtx := localemw.WithLocale(context.Background(), "en-US")
	require.Equal(t, "目标目录已存在：/tmp/example，请选择其他 Skill 或目录", i18n.ResolveErrorMessage(zhCtx, err, err.Error()))
	require.Equal(t, "Target directory already exists: /tmp/example. Choose another skill or directory.", i18n.ResolveErrorMessage(enCtx, err, err.Error()))

	err = failure(&service.WorkspaceOperationError{
		Message: "原目录保存在 /tmp/recovery",
		Err:     errors.New("private database details"),
	})
	msg := nhttp.CoreErrorFromError(err).GetMessage()
	require.Contains(t, msg, "原目录保存在 /tmp/recovery")
	require.NotContains(t, msg, "private database details")
}
