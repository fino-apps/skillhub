package repo

import (
	"context"
	"errors"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
)

var ErrMcpSyncConflict = errors.New("MCP sync state conflicts with another operation")

type McpSyncExpectation struct {
	Owned    bool
	Baseline string
}

// McpSyncJournal persists ownership and per-file recovery records.
type McpSyncJournal interface {
	Target(context.Context, string, string) (model.McpSyncTargetSnapshot, error)
	Operation(context.Context, string) (model.McpSyncOperationSnapshot, error)
	History(context.Context, string, string) ([]model.McpSyncOperationSnapshot, error)
	Pending(context.Context) ([]model.McpSyncOperationSnapshot, error)
	Prepare(context.Context, model.McpSyncOperationSnapshot, *McpSyncExpectation) error
	Finish(context.Context, string, string) error
	AbandonConflict(context.Context, string, string) error
}
