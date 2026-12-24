package mapper

import (
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
)

func ToAppUpdateStatusResponse(status service.AppUpdateStatus) *pb.AppUpdateStatusResponse {
	return &pb.AppUpdateStatusResponse{
		State:           status.State,
		Version:         status.Version,
		DownloadedBytes: status.DownloadedBytes,
		TotalBytes:      status.TotalBytes,
		Error:           status.Error,
		CanRelaunch:     status.CanRelaunch,
	}
}
