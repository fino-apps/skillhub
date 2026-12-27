package mapper

import (
	"strings"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
)

func ToSkillFilter(in *pb.ListSkillsRequest) repo.SkillFilter {
	return repo.SkillFilter{
		Keyword:    strings.TrimSpace(in.GetKeyword()),
		SourceKeys: in.GetSourceKeys(),
		Categories: in.GetCategories(),
		Tags:       in.GetTags(),
		HasUpdate:  in.GetHasUpdate(),
	}
}

func ToContributionProject(project *pb.ContributionProject) service.ContributionProject {
	if project == nil {
		return service.ContributionProject{}
	}

	return service.ContributionProject{
		Name: project.GetName(),
		Path: project.GetPath(),
	}
}

func ToVersionView(row model.SkillVersionSnapshot, available bool) *pb.VersionView {
	return &pb.VersionView{
		Id:                 string(row.ID),
		SkillId:            row.SkillId,
		Name:               row.Name,
		Notes:              row.Notes,
		SourceRef:          row.SourceRef,
		CommitSha:          row.CommitSha,
		ContentDigest:      row.ContentDigest,
		Available:          available,
		CreateTime:         row.CreateTime,
		UpstreamCommit:     row.UpstreamCommit,
		UpstreamRepository: row.UpstreamRepository,
		UpstreamPath:       row.UpstreamPath,
	}
}

func ToSkillDetailsView(details service.SkillDetails, defaultAvailable bool) *pb.SkillView {
	row := details.Skill
	view := &pb.SkillView{
		Id:                  string(row.ID),
		Name:                row.Name,
		Description:         row.Description,
		Category:            row.Category,
		Notes:               row.Notes,
		Tags:                details.Tags,
		RepositoryUrl:       row.RepositoryUrl,
		RepositoryPath:      row.RepositoryPath,
		LocalPath:           row.LocalPath,
		ImportKind:          row.ImportKind,
		Purpose:             row.Purpose,
		UpstreamName:        row.UpstreamName,
		UpstreamUrl:         row.UpstreamUrl,
		ArchiveUrl:          row.ArchiveUrl,
		ArchiveEtag:         row.ArchiveEtag,
		ArchiveLastModified: row.ArchiveLastModified,
		CreateTime:          row.CreateTime,
		UpdateTime:          row.UpdateTime,
		Revision:            details.Revision,
	}
	for _, project := range service.ContributionProjects(row.ContributionProjects) {
		view.ContributionProjects = append(view.ContributionProjects, &pb.ContributionProject{
			Name: project.Name,
			Path: project.Path,
		})
	}
	if details.Default != nil {
		view.DefaultVersion = ToVersionView(*details.Default, defaultAvailable)
	}

	return view
}

func ToMergeSkillEntry(entry service.MergeSkillEntry) *pb.MergeSkillEntry {
	return &pb.MergeSkillEntry{
		Id:             entry.ID,
		Name:           entry.Name,
		Source:         entry.Source,
		VersionCount:   entry.VersionCount,
		DefaultVersion: entry.DefaultVersion,
	}
}

func ToVersionMergeSummary(summary service.VersionMergeSummary) *pb.VersionMergeSummary {
	response := &pb.VersionMergeSummary{
		AddedVersions:     summary.Added,
		RestoredSnapshots: summary.Restored,
		SkippedVersions:   summary.Skipped,
		Revision:          summary.Revision,
	}
	for _, change := range summary.Changes {
		response.Changes = append(response.Changes, &pb.VersionMergeChange{
			VersionId:          string(change.Version.ID),
			CommitSha:          change.Version.CommitSha,
			ContentDigest:      change.Version.ContentDigest,
			Notes:              change.Version.Notes,
			Source:             change.Source,
			Action:             change.Action,
			RestoredVersionIds: change.Restored,
		})
	}

	return response
}

func ToWorkspaceLinkResponse(result service.WorkspaceLinkStatus) *pb.GetWorkspaceLinkResponse {
	return &pb.GetWorkspaceLinkResponse{
		Linked:          result.Linked,
		SkillId:         result.SkillID,
		SkillName:       result.SkillName,
		BaseDigest:      result.BaseDigest,
		WorkspaceDigest: result.WorkspaceDigest,
		TargetVersionId: result.TargetVersionID,
		TargetDigest:    result.TargetDigest,
		State:           result.State,
		Problem:         result.Problem,
	}
}
