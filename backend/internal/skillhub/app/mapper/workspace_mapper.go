package mapper

import (
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
)

func ToWorkspaceItemView(item service.WorkspaceItem) *pb.WorkspaceView {
	return &pb.WorkspaceView{
		Id:               item.ID,
		Name:             item.Name,
		Scope:            item.Scope,
		Path:             item.Path,
		ExtraDirectories: item.ExtraDirectories,
		ProjectRoot:      item.ProjectRoot,
		Icon:             item.Icon,
		IconColor:        item.IconColor,
		SortOrder:        item.SortOrder,
	}
}

func ToWorkspaceItemViews(items []service.WorkspaceItem) []*pb.WorkspaceView {
	views := make([]*pb.WorkspaceView, 0, len(items))
	for _, item := range items {
		views = append(views, ToWorkspaceItemView(item))
	}

	return views
}

func ToWorkspaceItem(view *pb.WorkspaceView) service.WorkspaceItem {
	if view == nil {
		return service.WorkspaceItem{}
	}

	return service.WorkspaceItem{
		ID:               view.GetId(),
		Name:             view.GetName(),
		Scope:            view.GetScope(),
		Path:             view.GetPath(),
		ExtraDirectories: view.GetExtraDirectories(),
		ProjectRoot:      view.GetProjectRoot(),
		Icon:             view.GetIcon(),
		IconColor:        view.GetIconColor(),
		SortOrder:        view.GetSortOrder(),
	}
}

func ToWorkspaceItems(views []*pb.WorkspaceView) []service.WorkspaceItem {
	items := make([]service.WorkspaceItem, 0, len(views))
	for _, view := range views {
		items = append(items, ToWorkspaceItem(view))
	}

	return items
}
