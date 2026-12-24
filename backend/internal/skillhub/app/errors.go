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
		if errors.Is(err, service.ErrInvalid) {
			return errcode.WrapPlatformBadRequest(err, errorx.WithExtraMessage(workspace.Message))
		}
		return errcode.WrapPlatformInternalServerError(err, errorx.WithExtraMessage(workspace.Message))
	case errors.As(err, &snapshot):
		return errcode.WrapPlatformBadRequest(err, errorx.WithExtraMessage(snapshot.Error()))
	case errors.As(err, &checkout):
		return errcode.WrapPlatformBadRequest(err, errorx.WithExtraMessage(checkout.Stage+"失败，"+checkout.Hint))
	case errors.As(err, &lfs):
		return errcode.WrapPlatformBadRequest(err, errorx.WithExtraMessage(lfs.Error()))
	case errors.Is(err, repo.ErrNotFound):
		return errcode.WrapPlatformNotFound(err)
	case errors.Is(err, repo.ErrMcpBackupLimit):
		return errcode.WrapPlatformBadRequest(err, errorx.WithExtraMessage(err.Error()))
	case errors.Is(err, repo.ErrPageToken), errors.Is(err, service.ErrInvalid):
		return errcode.WrapPlatformBadRequest(err)
	case errors.Is(err, service.ErrUsageRebuildRequired), errors.Is(err, repo.ErrMcpAccessVersion):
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
	case errcode.IsPlatformBadRequest(mapped):
		reason = "invalid_input"
	case errcode.IsPlatformNotFound(mapped):
		reason = "not_found"
	case errcode.IsPlatformConflict(mapped):
		reason = "conflict"
	}
	if reason != "" {
		logs.Ctx(ctx).Warnw(operation+" rejected", "reason", reason)
	}
	return mapped
}
