package service

import (
	"context"
	"encoding/hex"
	"errors"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/google/uuid"
)

var ErrMcpWriteDisabled = errors.New("MCP metadata writing is disabled")

func (s *Library) McpMetadataWriteEnabled(ctx context.Context) (bool, error) {
	var enabled bool
	err := s.store.Transaction(ctx, func(tx repo.LibraryTx) error {
		var err error
		enabled, err = tx.McpWriteEnabled()
		return err
	})
	return enabled, err
}

func (s *Library) SetMcpMetadataWriteEnabled(ctx context.Context, enabled bool) error {
	return s.store.Transaction(ctx, func(tx repo.LibraryTx) error {
		return tx.SetMcpWriteEnabled(enabled)
	})
}

// OrganizeFromMCP checks authorization and every revision in the transaction
// that applies the entire batch. MCP must supply a revision for each item.
func (s *Library) OrganizeFromMCP(ctx context.Context, changes []MetadataChange) error {
	if len(changes) == 0 || len(changes) > 100 {
		return ErrInvalid
	}

	seen := make(map[string]bool, len(changes))
	for _, change := range changes {
		if _, err := uuid.Parse(change.SkillID); err != nil ||
			seen[change.SkillID] ||
			len(change.Revision) != 64 ||
			(change.Category == nil && change.Purpose == nil && len(change.AddTags) == 0 && len(change.RemoveTags) == 0) {
			return ErrInvalid
		}

		if _, err := hex.DecodeString(change.Revision); err != nil {
			return ErrInvalid
		}

		seen[change.SkillID] = true
	}

	return s.store.Transaction(ctx, func(tx repo.LibraryTx) error {
		enabled, err := tx.McpWriteEnabled()
		if err != nil || !enabled {
			return ErrMcpWriteDisabled
		}

		for _, change := range changes {
			versions, err := tx.SkillVersions(change.SkillID)
			if err != nil {
				return err
			}

			if len(versions) == 0 {
				return ErrConflict
			}

			for _, version := range versions {
				if !s.usableSnapshot(version) {
					return ErrConflict
				}
			}
		}

		return organizeChanges(tx, changes)
	})
}
