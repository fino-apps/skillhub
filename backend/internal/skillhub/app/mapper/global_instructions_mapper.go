package mapper

import (
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
)

func ToGlobalInstructionsResponse(state service.GlobalInstructionsState) *pb.GetGlobalInstructionsResponse {
	return &pb.GetGlobalInstructionsResponse{
		Content:    state.Content,
		UpdatedAt:  state.UpdatedAt,
		Revision:   state.Revision,
		SourcePath: state.SourcePath,
		Targets:    ToGlobalInstructionTargets(state.Targets),
	}
}

func ToGlobalInstructionTargets(targets []service.GlobalInstructionTarget) []*pb.GlobalInstructionTarget {
	out := make([]*pb.GlobalInstructionTarget, 0, len(targets))
	for _, target := range targets {
		out = append(out, ToGlobalInstructionTarget(target))
	}

	return out
}

func ToGlobalInstructionTarget(target service.GlobalInstructionTarget) *pb.GlobalInstructionTarget {
	return &pb.GlobalInstructionTarget{
		Client:         target.Client,
		Label:          target.Label,
		Path:           target.Path,
		Detected:       target.Detected,
		Status:         target.Status,
		ContentHash:    target.ContentHash,
		BackupPath:     target.BackupPath,
		Note:           target.Note,
		Error:          target.Error,
		CurrentContent: target.CurrentContent,
	}
}
