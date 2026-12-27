package mapper

import (
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/safecount"
	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
)

func ToImportMetadata(input *pb.ImportMetadata) service.Metadata {
	return service.Metadata{
		Category:     input.GetCategory(),
		Tags:         input.GetTags(),
		Purpose:      input.GetPurpose(),
		Notes:        input.GetNotes(),
		UpstreamName: input.GetUpstreamName(),
		UpstreamURL:  input.GetUpstreamUrl(),
	}
}

func ToCandidateViews(items []service.Candidate) []*pb.SkillCandidate {
	result := make([]*pb.SkillCandidate, 0, len(items))
	for _, item := range items {
		result = append(result, &pb.SkillCandidate{
			Path:             item.Path,
			Name:             item.Name,
			Description:      item.Description,
			Problem:          item.Problem,
			TreeId:           item.TreeID,
			ContentDigest:    item.ContentDigest,
			Disabled:         item.Disabled,
			DisabledReason:   item.DisabledReason,
			ReadOnly:         item.ReadOnly,
			Source:           item.Source,
			SecurityFindings: ToSecurityFindings(item.SecurityFindings),
		})
	}

	return result
}

func ToSecurityFindings(items []service.SecurityFinding) []*pb.SecurityFinding {
	if len(items) == 0 {
		return nil
	}

	result := make([]*pb.SecurityFinding, 0, len(items))
	for _, item := range items {
		result = append(result, &pb.SecurityFinding{
			Rule:     item.Rule,
			Severity: item.Severity,
			Path:     item.Path,
			Line:     safecount.Int32(int64(item.Line)),
			Summary:  item.Summary,
			Excerpt:  item.Excerpt,
		})
	}

	return result
}

func ToImportSkillResponse(result *service.ImportResult, formatErr func(error) string) *pb.ImportSkillResponse {
	response := &pb.ImportSkillResponse{
		AddedCount:    safecount.Int32(int64(result.Added)),
		ExistingCount: safecount.Int32(int64(result.Existing)),
	}
	for _, item := range result.Failures {
		response.Failures = append(response.Failures, &pb.ImportFailure{
			Path:    item.Path,
			Message: formatErr(item.Err),
		})
	}

	return response
}
