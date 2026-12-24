package mapper

import (
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
)

func ToMcpServerView(server service.McpView) *pb.McpServerView {
	return &pb.McpServerView{
		Id:          server.ID,
		Name:        server.Name,
		Transport:   server.Transport,
		Command:     server.Command,
		Args:        server.Args,
		Url:         server.URL,
		Description: server.Description,
		EnvNames:    server.EnvNames,
		HeaderNames: server.HeaderNames,
	}
}

func ToMcpVariables(values []*pb.McpVariableInput) []service.McpVariable {
	result := make([]service.McpVariable, 0, len(values))
	for _, value := range values {
		if value == nil {
			result = append(result, service.McpVariable{})
			continue
		}

		result = append(result, service.McpVariable{
			Name:  value.GetName(),
			Value: value.Value,
		})
	}

	return result
}
