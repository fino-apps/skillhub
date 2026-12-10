package app

import (
	"context"
	"time"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/safecount"
	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
)

func recommendationSummaryView(record service.ProjectRecommendationRecord) *pb.ProjectRecommendationSummaryView {
	pendingLocal := 0
	for _, item := range record.LocalSkills {
		if !item.Dismissed {
			pendingLocal++
		}
	}

	pendingDiscovery := 0
	for _, item := range record.DiscoverySkills {
		if !item.Dismissed {
			pendingDiscovery++
		}
	}

	pendingCustom := 0
	for _, item := range record.CustomProposals {
		if !item.Dismissed {
			pendingCustom++
		}
	}

	pendingCleanup := 0
	for _, item := range record.ExistingSkills {
		if !item.Dismissed && (item.Verdict == "remove" || item.Verdict == "replace") {
			pendingCleanup++
		}
	}

	return &pb.ProjectRecommendationSummaryView{
		Id:                    record.ID,
		ProjectPath:           record.ProjectPath,
		ProjectName:           record.ProjectName,
		SourceClient:          record.SourceClient,
		ProjectTags:           record.ProjectTags,
		Summary:               record.Summary,
		PendingLocalCount:     safecount.Int32(int64(pendingLocal)),
		PendingDiscoveryCount: safecount.Int32(int64(pendingDiscovery)),
		PendingCustomCount:    safecount.Int32(int64(pendingCustom)),
		PendingCleanupCount:   safecount.Int32(int64(pendingCleanup)),
		CreateTime:            formatRecommendationTime(record.CreateTime),
		UpdateTime:            formatRecommendationTime(record.UpdateTime),
	}
}

func (s skillhubServer) recommendationView(ctx context.Context, record service.ProjectRecommendationRecord) *pb.ProjectRecommendationView {
	localViews := make([]*pb.LocalSkillRecommendationView, 0, len(record.LocalSkills))
	for _, item := range record.LocalSkills {
		view := &pb.LocalSkillRecommendationView{
			SkillId:   item.SkillID,
			Priority:  item.Priority,
			Reason:    item.Reason,
			Dismissed: item.Dismissed,
		}
		if s.library != nil {
			if details, err := s.library.Detail(ctx, item.SkillID); err == nil {
				view.Skill = s.skillView(details)
			} else {
				view.Missing = true
			}
		} else {
			view.Missing = true
		}
		localViews = append(localViews, view)
	}

	discoveryViews := make([]*pb.DiscoverySkillRecommendationView, 0, len(record.DiscoverySkills))
	for _, item := range record.DiscoverySkills {
		discoveryViews = append(discoveryViews, &pb.DiscoverySkillRecommendationView{
			Provider:   item.Provider,
			ExternalId: item.ExternalID,
			Name:       item.Name,
			Source:     item.Source,
			Reason:     item.Reason,
			Dismissed:  item.Dismissed,
		})
	}

	customViews := make([]*pb.CustomSkillProposalView, 0, len(record.CustomProposals))
	for _, item := range record.CustomProposals {
		customViews = append(customViews, &pb.CustomSkillProposalView{
			SuggestedName: item.SuggestedName,
			Purpose:       item.Purpose,
			KeyRules:      item.KeyRules,
			Reason:        item.Reason,
			Dismissed:     item.Dismissed,
		})
	}

	existingViews := make([]*pb.ExistingSkillAssessmentView, 0, len(record.ExistingSkills))
	for _, item := range record.ExistingSkills {
		existingViews = append(existingViews, &pb.ExistingSkillAssessmentView{
			Name:               item.Name,
			Directory:          item.Directory,
			Verdict:            item.Verdict,
			Reason:             item.Reason,
			ReplacementSkillId: item.ReplacementSkillID,
			ReplacementName:    item.ReplacementName,
			Dismissed:          item.Dismissed,
		})
	}

	return &pb.ProjectRecommendationView{
		Id:              record.ID,
		ProjectPath:     record.ProjectPath,
		ProjectName:     record.ProjectName,
		SourceClient:    record.SourceClient,
		ProjectTags:     record.ProjectTags,
		Summary:         record.Summary,
		LocalSkills:     localViews,
		DiscoverySkills: discoveryViews,
		CustomProposals: customViews,
		ExistingSkills:  existingViews,
		CreateTime:      formatRecommendationTime(record.CreateTime),
		UpdateTime:      formatRecommendationTime(record.UpdateTime),
	}
}

func recommendationAgentView(agent service.RecommendationAgent) *pb.RecommendationAgentView {
	return &pb.RecommendationAgentView{
		Id:         agent.ID,
		Label:      agent.Label,
		BinaryPath: agent.BinaryPath,
	}
}

func recommendationTaskView(task service.RecommendationTask) *pb.RecommendationTaskView {
	return &pb.RecommendationTaskView{
		ProjectPath:      task.ProjectPath,
		Agent:            task.Agent,
		Status:           task.Status,
		RecommendationId: task.RecommendationID,
		Error:            task.Error,
		StartedAt:        formatRecommendationTime(task.StartedAt),
		FinishedAt:       formatRecommendationTime(task.FinishedAt),
	}
}

func formatRecommendationTime(t time.Time) string {
	if t.IsZero() {
		return ""
	}
	return t.UTC().Format(time.RFC3339)
}
