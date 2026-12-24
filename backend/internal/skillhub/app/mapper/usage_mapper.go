package mapper

import (
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
)

func ToUsageSettingsResponse(view service.UsageSettingsView) *pb.GetSkillUsageSettingsResponse {
	clients := make([]*pb.UsageClientOption, 0, len(view.AvailableClients))
	for _, c := range view.AvailableClients {
		clients = append(clients, &pb.UsageClientOption{
			Id:        c.ID,
			Label:     c.Label,
			Supported: c.Supported,
		})
	}

	exclusions := make([]*pb.UsageExclusion, 0, len(view.Exclusions))
	for _, item := range view.Exclusions {
		exclusions = append(exclusions, &pb.UsageExclusion{
			WorkspacePath:  item.WorkspacePath,
			WorkspaceScope: item.WorkspaceScope,
		})
	}

	return &pb.GetSkillUsageSettingsResponse{
		Enabled:          view.Enabled,
		Clients:          view.Clients,
		LookbackDays:     view.LookbackDays,
		LastScannedAt:    view.LastScannedAt,
		LastScanError:    view.LastScanError,
		TotalEvents:      view.TotalEvents,
		TrackedFiles:     view.TrackedFiles,
		AvailableClients: clients,
		Exclusions:       exclusions,
	}
}

func ToUsageStatsResponse(stats service.UsageStatsView) *pb.GetSkillUsageStatsResponse {
	daily := usageBucketsToProto(stats.Daily)
	hourly := usageBucketsToProto(stats.Hourly)

	ranking := make([]*pb.UsageSkillRankItem, 0, len(stats.Ranking))
	for _, item := range stats.Ranking {
		ranking = append(ranking, &pb.UsageSkillRankItem{
			SkillId:       item.SkillID,
			SkillName:     item.SkillName,
			SkillFilePath: item.SkillFilePath,
			Calls:         item.Calls,
			Percentage:    item.Percentage,
			LastUsedAt:    item.LastUsedAt,
			ByClient:      usageBreakdownsToProto(item.ByClient),
			ByProject:     usageBreakdownsToProto(item.ByProject),
			ByModel:       usageBreakdownsToProto(item.ByModel),
		})
	}

	workspaces := make([]*pb.UsageWorkspaceOption, 0, len(stats.Workspaces))
	for _, ws := range stats.Workspaces {
		workspaces = append(workspaces, &pb.UsageWorkspaceOption{
			WorkspacePath:  ws.WorkspacePath,
			WorkspaceScope: ws.WorkspaceScope,
			Label:          ws.Label,
			Calls:          ws.Calls,
		})
	}

	return &pb.GetSkillUsageStatsResponse{
		Enabled:       stats.Enabled,
		LastScannedAt: stats.LastScannedAt,
		LastScanError: stats.LastScanError,
		RangeStart:    stats.RangeStart,
		RangeEnd:      stats.RangeEnd,
		TotalCalls:    stats.TotalCalls,
		GroupBy:       stats.GroupBy,
		SeriesLegend:  usageBreakdownsToProto(stats.SeriesLegend),
		Daily:         daily,
		Hourly:        hourly,
		Ranking:       ranking,
		Workspaces:    workspaces,
	}
}

func usageBreakdownsToProto(items []service.UsageBreakdown) []*pb.UsageBreakdownItem {
	out := make([]*pb.UsageBreakdownItem, 0, len(items))
	for _, item := range items {
		out = append(out, &pb.UsageBreakdownItem{
			Key:        item.Key,
			Label:      item.Label,
			Calls:      item.Calls,
			Percentage: item.Percentage,
		})
	}

	return out
}

func usageBucketsToProto(items []service.UsageDailyBucket) []*pb.UsageDailyBucket {
	out := make([]*pb.UsageDailyBucket, 0, len(items))
	for _, item := range items {
		segments := make([]*pb.UsageDaySegment, 0, len(item.Segments))
		for _, seg := range item.Segments {
			segments = append(segments, &pb.UsageDaySegment{
				Key:   seg.Key,
				Label: seg.Label,
				Calls: seg.Calls,
			})
		}
		out = append(out, &pb.UsageDailyBucket{
			DayKey:     item.DayKey,
			Label:      item.Label,
			TotalCalls: item.TotalCalls,
			Segments:   segments,
		})
	}

	return out
}
