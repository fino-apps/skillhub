package mcpconfig

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"path/filepath"
	"reflect"
	"sync"
	"time"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
)

// SyncPreview never exposes configuration values or fingerprints.
type SyncPreview = service.McpSyncPreview
type SyncResult = service.McpSyncResult

type syncPlan struct {
	expires     time.Time
	serverID    string
	inputDigest string
	changes     []plannedChange
}

type plannedChange struct {
	client   string
	change   FileChange
	owned    bool
	baseline string
}

// Planner stores reviewed changes briefly in memory, then checks the server
// definition again on execution. Paths come only from configured sources.
type Planner struct {
	Writer  *Writer
	Sources []Source
	mu      sync.Mutex
	plans   map[string]syncPlan
}

func inputFingerprint(input service.McpInput) (string, error) {
	entry, err := jsonEntry("cursor", input)
	if err != nil {
		return "", err
	}
	data, err := json.Marshal(struct {
		Name  string
		Entry map[string]any
	}{input.Name, entry})
	if err != nil {
		return "", err
	}
	return digest(data), nil
}

// Preview reads client files without modifying them. Taking over an unmanaged
// entry requires an explicit choice; changes to an owned entry are conflicts.
func (p *Planner) Preview(ctx context.Context, serverID string, input service.McpInput, clients, takeover []string) (string, []SyncPreview, error) {
	return p.preview(ctx, serverID, input, clients, takeover, false)
}

func (p *Planner) PreviewRemoval(ctx context.Context, serverID string, input service.McpInput, clients []string) (string, []SyncPreview, error) {
	return p.preview(ctx, serverID, input, clients, nil, true)
}

func (p *Planner) preview(ctx context.Context, serverID string, input service.McpInput, clients, takeover []string, remove bool) (string, []SyncPreview, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.Writer == nil || p.Writer.Journal == nil || serverID == "" || len(clients) == 0 || len(clients) > len(p.Sources) {
		return "", nil, ErrInvalid
	}

	desired, err := inputFingerprint(input)
	if err != nil {
		return "", nil, err
	}
	desiredEntry, err := jsonEntry("cursor", input)
	if err != nil {
		return "", nil, err
	}
	if remove {
		desiredEntry = nil
	}

	if _, err := p.Writer.Recover(ctx); err != nil {
		return "", nil, err
	}
	pending, err := p.Writer.Journal.Pending(ctx)
	if err != nil {
		return "", nil, err
	}
	blocked := map[string]bool{}
	for _, op := range pending {
		blocked[op.PathKey] = true
	}
	allowed := map[string]bool{}
	for _, client := range takeover {
		allowed[client] = true
	}
	requested := map[string]bool{}
	for _, client := range clients {
		if requested[client] {
			return "", nil, ErrInvalid
		}
		requested[client] = true
	}

	plan := syncPlan{
		expires:     time.Now().Add(10 * time.Minute),
		serverID:    serverID,
		inputDigest: desired,
	}
	var previews []SyncPreview
	paths := map[string]int{}
	for _, source := range p.Sources {
		if !requested[source.Client] {
			continue
		}
		delete(requested, source.Client)
		preview := SyncPreview{
			Client:          source.Client,
			Path:            source.Path,
			Status:          "unavailable",
			BackupDirectory: p.Writer.BackupDir,
		}

		path, err := canonicalTarget(source.Path)
		if err != nil {
			previews = append(previews, preview)
			continue
		}
		preview.Path = path

		if i, ok := paths[path]; ok {
			previews[i].Status = "conflict"
			preview.Status = "conflict"
			previews = append(previews, preview)
			continue
		}
		paths[path] = len(previews)

		if blocked[digest([]byte(path))] {
			preview.Status = "recovery_required"
			previews = append(previews, preview)
			continue
		}

		before, _, exists, err := readTarget(path)
		if err != nil {
			previews = append(previews, preview)
			continue
		}
		parseData := before
		if !exists && source.Client != "codex" {
			parseData = []byte("{}")
		}
		candidates, err := Parse(source.Client, parseData)
		if err != nil {
			preview.Status = "unsupported"
			previews = append(previews, preview)
			continue
		}

		var current *Candidate
		for i := range candidates {
			if candidates[i].Name == input.Name {
				current = &candidates[i]
				break
			}
		}
		if current != nil && len(current.Unsupported) != 0 {
			preview.Status = "unsupported"
			previews = append(previews, preview)
			continue
		}

		var actualEntry map[string]any
		if current != nil {
			actualEntry, err = jsonEntry("cursor", current.Input)
			if err != nil {
				preview.Status = "unsupported"
				previews = append(previews, preview)
				continue
			}
		}
		for _, field := range []string{"command", "args", "url", "env", "headers"} {
			if !reflect.DeepEqual(actualEntry[field], desiredEntry[field]) {
				preview.ChangedFields = append(preview.ChangedFields, field)
			}
		}

		target, err := p.Writer.Journal.Target(ctx, digest([]byte(path)), input.Name)
		owned := err == nil
		if err != nil && !errors.Is(err, repo.ErrNotFound) {
			return "", nil, err
		}

		if remove {
			switch {
			case owned && target.ServerId != serverID:
				preview.Status = "conflict"
			case owned && current == nil:
				preview.Status = "modified"
			case owned:
				actual, err := inputFingerprint(current.Input)
				if err != nil || actual != target.EntryDigest {
					preview.Status = "modified"
				} else {
					preview.Status = "remove"
				}
			case current != nil:
				preview.Status = "unmanaged"
			default:
				preview.Status = "unchanged"
			}
		} else {
			switch {
			case owned && target.ServerId != serverID:
				preview.Status = "conflict"
			case owned && current == nil:
				preview.Status = "modified"
				if allowed[source.Client] {
					preview.Status = "takeover"
				}
			case owned:
				actual, err := inputFingerprint(current.Input)
				if err != nil {
					preview.Status = "unsupported"
				} else if actual != target.EntryDigest {
					preview.Status = "modified"
					if allowed[source.Client] {
						preview.Status = "takeover"
					}
				} else if actual == desired {
					preview.Status = "unchanged"
				} else {
					preview.Status = "update"
				}
			case current != nil && !allowed[source.Client]:
				preview.Status = "unmanaged"
			case current != nil:
				preview.Status = "takeover"
			default:
				preview.Status = "add"
			}
		}

		if preview.Status == "add" || preview.Status == "update" || preview.Status == "takeover" || preview.Status == "remove" {
			var after []byte
			var entry *service.McpInput
			entryDigest := ""
			if !remove {
				entry = &input
				entryDigest = desired
			}
			if source.Client == "codex" {
				after, err = RenderTOML(before, input.Name, entry)
			} else {
				after, err = RenderJSON(source.Client, before, input.Name, entry)
			}
			if err != nil {
				preview.Status = "unsupported"
			} else {
				plan.changes = append(plan.changes, plannedChange{
					client: source.Client,
					change: FileChange{
						Path:         path,
						ServerID:     serverID,
						EntryName:    input.Name,
						EntryDigest:  entryDigest,
						BeforeExists: exists,
						Before:       before,
						After:        after,
						Expectation: &repo.McpSyncExpectation{
							Owned:    owned,
							Baseline: target.EntryDigest,
						},
					},
					owned:    owned,
					baseline: target.EntryDigest,
				})
			}
		}
		previews = append(previews, preview)
	}
	if len(requested) != 0 {
		return "", nil, ErrInvalid
	}

	filtered := plan.changes[:0]
	for _, change := range plan.changes {
		if previews[paths[change.change.Path]].Status != "conflict" {
			filtered = append(filtered, change)
		}
	}
	plan.changes = filtered
	if len(plan.changes) == 0 {
		return "", previews, nil
	}

	var raw [32]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return "", nil, err
	}
	token := hex.EncodeToString(raw[:])
	if p.plans == nil {
		p.plans = make(map[string]syncPlan)
	}
	for key, old := range p.plans {
		if time.Now().After(old.expires) {
			delete(p.plans, key)
		}
	}
	if len(p.plans) >= 32 {
		return "", nil, ErrInvalid
	}
	p.plans[token] = plan
	return token, previews, nil
}

// Apply consumes the preview once and returns an independent result per file.
func (p *Planner) Apply(ctx context.Context, token, serverID string, input service.McpInput) ([]SyncResult, error) {
	p.mu.Lock()
	defer p.mu.Unlock()

	plan, ok := p.plans[token]
	delete(p.plans, token)
	fingerprint, err := inputFingerprint(input)
	if !ok || err != nil || time.Now().After(plan.expires) || plan.serverID != serverID || plan.inputDigest != fingerprint {
		return nil, service.ErrConflict
	}

	results := make([]SyncResult, 0, len(plan.changes))
	for _, change := range plan.changes {
		target, lookupErr := p.Writer.Journal.Target(ctx, digest([]byte(change.change.Path)), change.change.EntryName)
		if (lookupErr == nil && (!change.owned || target.ServerId != serverID || target.EntryDigest != change.baseline)) ||
			(errors.Is(lookupErr, repo.ErrNotFound) && change.owned) {
			results = append(results, SyncResult{
				Client: change.client,
				Status: "conflict",
			})
			continue
		}
		if lookupErr != nil && !errors.Is(lookupErr, repo.ErrNotFound) {
			results = append(results, SyncResult{
				Client: change.client,
				Status: "failed",
			})
			continue
		}

		id, err := p.Writer.Apply(ctx, change.change)
		status := "complete"
		if err != nil {
			status = "failed"
			if errors.Is(err, ErrChanged) || errors.Is(err, repo.ErrMcpSyncConflict) {
				status = "conflict"
			} else if errors.Is(err, repo.ErrMcpBackupLimit) {
				status = "backup_full"
			}
		}

		results = append(results, SyncResult{
			Client:      change.client,
			Status:      status,
			OperationID: id,
		})
	}

	return results, nil
}

func (p *Planner) Restore(ctx context.Context, serverID, client, operationID string) (string, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.Writer == nil || p.Writer.Journal == nil {
		return "", service.ErrInvalid
	}
	if _, err := p.Writer.Recover(ctx); err != nil {
		return "", err
	}
	operation, err := p.Writer.Journal.Operation(ctx, operationID)
	if err != nil || operation.ServerId != serverID {
		return "", service.ErrInvalid
	}
	for _, source := range p.Sources {
		if source.Client == client {
			id, err := p.Writer.Restore(ctx, operationID, source.Path)
			if errors.Is(err, ErrChanged) || errors.Is(err, repo.ErrMcpSyncConflict) {
				return "", service.ErrConflict
			}
			return id, err
		}
	}
	return "", service.ErrInvalid
}

// History displays only records still associated with a configured source.
func (p *Planner) History(ctx context.Context, serverID, before string) ([]service.McpSyncHistory, string, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.Writer == nil || p.Writer.Journal == nil {
		return nil, "", service.ErrInvalid
	}
	if _, err := p.Writer.Recover(ctx); err != nil {
		return nil, "", err
	}
	rows, err := p.Writer.Journal.History(ctx, serverID, before)
	if err != nil {
		return nil, "", err
	}
	next := ""
	if len(rows) > 50 {
		rows = rows[:50]
		next = string(rows[len(rows)-1].ID)
	}
	paths := make(map[string]string, len(p.Sources))
	for _, source := range p.Sources {
		if path, err := canonicalTarget(source.Path); err == nil {
			paths[path] = source.Client
		}
	}
	result := make([]service.McpSyncHistory, 0, len(rows))
	for _, row := range rows {
		client, ok := paths[row.TargetPath]
		if !ok || digest([]byte(row.TargetPath)) != row.PathKey {
			continue
		}
		item := service.McpSyncHistory{
			Client:      client,
			Path:        row.TargetPath,
			Status:      row.Status,
			OperationID: string(row.ID),
		}
		backupExists := false
		if backup, err := p.Writer.backupPath(row); err == nil && (row.Status == "complete" || row.Status == "aborted") {
			item.BackupAvailable = true
			_, _, backupExists, _ = readTarget(backup)
		}
		item.RestoreAvailable = row.Status == "complete" && row.BaselineRecorded && (!row.BeforeExists || backupExists)
		if row.CreateTime != nil {
			item.CreateTime = row.CreateTime.Format()
		}
		result = append(result, item)
	}
	return result, next, nil
}

// KeepConflict releases a blocked journal entry after the user elects to keep
// the current file. Any divergent managed entry remains a preview conflict.
func (p *Planner) KeepConflict(ctx context.Context, serverID, client, operationID string) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.Writer == nil || p.Writer.Journal == nil || !filepath.IsAbs(p.Writer.BackupDir) {
		return service.ErrInvalid
	}
	p.Writer.mu.Lock()
	defer p.Writer.mu.Unlock()
	unlock, err := lockJournal(p.Writer.BackupDir)
	if err != nil {
		return err
	}
	defer unlock()
	op, err := p.Writer.Journal.Operation(ctx, operationID)
	if err != nil || op.ServerId != serverID || op.Status != "conflict" {
		return service.ErrConflict
	}
	for _, source := range p.Sources {
		if source.Client != client {
			continue
		}
		path, err := canonicalTarget(source.Path)
		if err != nil || path != op.TargetPath || digest([]byte(path)) != op.PathKey {
			return service.ErrConflict
		}
		if err := p.Writer.Journal.AbandonConflict(ctx, operationID, serverID); err != nil {
			return service.ErrConflict
		}
		return nil
	}
	return service.ErrInvalid
}

// DeleteBackup accepts only a configured client and a record owned by the server.
func (p *Planner) DeleteBackup(ctx context.Context, serverID, client, operationID string) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.Writer == nil || p.Writer.Journal == nil {
		return service.ErrInvalid
	}
	for _, source := range p.Sources {
		if source.Client == client {
			err := p.Writer.DeleteBackup(ctx, serverID, operationID, source.Path)
			if errors.Is(err, ErrChanged) || errors.Is(err, ErrInvalid) || errors.Is(err, repo.ErrNotFound) {
				return service.ErrConflict
			}
			return err
		}
	}
	return service.ErrInvalid
}
