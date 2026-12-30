package app

import (
	"context"
	"errors"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	"github.com/fino-apps/skillhub/backend/pkg/errcode"
	"github.com/fino-io/finokit/errorx"
	"github.com/fino-io/finokit/logs"
)

func failure(err error) error {
	var snapshot *service.InvalidBackupSnapshot
	var checkout *service.GitHubCheckoutError
	var lfs *service.LFSPointerError
	var workspace *service.WorkspaceOperationError
	switch {
	case errors.As(err, &workspace):
		switch workspace.Code {
		case service.WorkspaceErrTargetExists:
			return errcode.WrapWorkspaceTargetExists(
				err,
				errorx.WithMessageParam("dir", workspace.Params["dir"]),
			)
		case service.WorkspaceErrSnapshotUnavailable:
			return errcode.WrapWorkspaceSnapshotUnavailable(err)
		case service.WorkspaceErrInvalidSkillSpec:
			return errcode.WrapWorkspaceInvalidSkillSpec(err)
		case service.WorkspaceErrCrossDevice:
			return errcode.WrapWorkspaceCrossDevice(err)
		}
		if errors.Is(err, service.ErrInvalid) {
			return errcode.WrapPlatformBadRequest(err, errorx.WithExtraMessage(workspace.Message))
		}
		return errcode.WrapPlatformInternalServerError(err, errorx.WithExtraMessage(workspace.Message))
	case errors.As(err, &snapshot):
		return errcode.WrapInvalidBackupSnapshot(
			err,
			errorx.WithMessageParam("versionId", string(snapshot.VersionID)),
		)
	case errors.As(err, &checkout):
		return errcode.WrapGitHubCheckoutFailed(
			err,
			errorx.WithMessageParam("stage", checkout.Stage),
			errorx.WithMessageParam("hint", checkout.Hint),
		)
	case errors.As(err, &lfs):
		return errcode.WrapLFSPointerDetected(
			err,
			errorx.WithMessageParam("path", lfs.Path),
		)
	case errors.Is(err, repo.ErrNotFound):
		return errcode.WrapPlatformNotFound(err)
	case errors.Is(err, repo.ErrMcpBackupLimit):
		return errcode.WrapPlatformBadRequest(err, errorx.WithExtraMessage(err.Error()))
	case errors.Is(err, repo.ErrPageToken), errors.Is(err, service.ErrInvalid):
		return errcode.WrapPlatformBadRequest(err)
	case errors.Is(err, service.ErrUsageRebuildRequired):
		return errcode.WrapUsageRebuildRequired(err)
	case errors.Is(err, repo.ErrMcpAccessVersion):
		return errcode.WrapPlatformConflict(err, errorx.WithExtraMessage(err.Error()))
	case errors.Is(err, service.ErrConflict):
		return errcode.WrapPlatformConflict(err)
	default:
		return err
	}
}

func failureMessage(err error) string {
	return failure(err).Error()
}

func rpcError(ctx context.Context, operation string, err error) error {
	mapped := failure(err)
	var reason string
	switch {
	case errors.Is(err, repo.ErrPageToken):
		reason = "invalid_page_token"
	case errcode.IsPlatformBadRequest(mapped),
		errcode.IsInvalidBackupSnapshot(mapped),
		errcode.IsGitHubCheckoutFailed(mapped),
		errcode.IsLFSPointerDetected(mapped),
		errcode.IsWorkspaceTargetExists(mapped),
		errcode.IsWorkspaceSnapshotUnavailable(mapped),
		errcode.IsWorkspaceInvalidSkillSpec(mapped),
		errcode.IsWorkspaceCrossDevice(mapped):
		reason = "invalid_input"
	case errcode.IsPlatformNotFound(mapped):
		reason = "not_found"
	case errcode.IsPlatformConflict(mapped), errcode.IsUsageRebuildRequired(mapped):
		reason = "conflict"
	}
	if reason != "" {
		logs.Ctx(ctx).Warnw(operation+" rejected", "reason", reason)
	}
	return mapped
}
