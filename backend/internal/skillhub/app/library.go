package app

import (
	"context"
	"errors"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	"github.com/fino-apps/skillhub/backend/pkg/errcode"
	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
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
	case errors.Is(err, service.ErrUsageRebuildRequired):
		return errcode.WrapPlatformConflict(err, errorx.WithExtraMessage(err.Error()))
	case errors.Is(err, service.ErrConflict):
		return errcode.WrapPlatformConflict(err)
	default:
		return err
	}
}

func (s skillhubServer) skillView(details service.SkillDetails) *pb.SkillView {
	row := details.Skill
	view := &pb.SkillView{
		Id:             string(row.ID),
		Name:           row.Name,
		Description:    row.Description,
		Category:       row.Category,
		Notes:          row.Notes,
		Tags:           details.Tags,
		RepositoryUrl:  row.RepositoryUrl,
		RepositoryPath: row.RepositoryPath,
		LocalPath:      row.LocalPath,
		ImportKind:     row.ImportKind,
		Purpose:        row.Purpose,
		UpstreamName:   row.UpstreamName,
		UpstreamUrl:    row.UpstreamUrl,
		CreateTime:     row.CreateTime,
		UpdateTime:     row.UpdateTime,
		Revision:       details.Revision,
	}
	for _, project := range service.ContributionProjects(row.ContributionProjects) {
		view.ContributionProjects = append(view.ContributionProjects, &pb.ContributionProject{
			Name: project.Name,
			Path: project.Path,
		})
	}
	if details.Default != nil {
		view.DefaultVersion = s.versionView(*details.Default)
	}
	return view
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

func contributionProject(project *pb.ContributionProject) service.ContributionProject {
	if project == nil {
		return service.ContributionProject{}
	}
	return service.ContributionProject{
		Name: project.GetName(),
		Path: project.GetPath(),
	}
}
