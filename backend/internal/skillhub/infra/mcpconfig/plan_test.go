package mcpconfig

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	"github.com/google/uuid"
)

func TestPlannerPreviewAndConflictProtection(t *testing.T) {
	ctx := context.Background()
	writer, dir := writerFixture(t)
	path := filepath.Join(dir, "config.json")
	initial := []byte(`{"other":true,"mcpServers":{"existing":{"command":"existing"}}}`)
	if err := os.WriteFile(path, initial, 0600); err != nil {
		t.Fatal(err)
	}
	p := Planner{Writer: writer, Sources: []Source{{Client: "cursor", Path: path}}}
	input := service.McpInput{Name: "example", Transport: "stdio", Command: "run"}
	token, preview, err := p.Preview(ctx, "owner", input, []string{"cursor"}, nil)
	if err != nil || token == "" || preview[0].Status != "add" {
		t.Fatalf("preview: %q %#v %v", token, preview, err)
	}
	if data, _ := os.ReadFile(path); string(data) != string(initial) {
		t.Fatal("preview modified file")
	}
	result, err := p.Apply(ctx, token, "owner", input)
	if err != nil || result[0].Status != "complete" {
		t.Fatalf("apply: %#v %v", result, err)
	}
	_, preview, err = p.Preview(ctx, "owner", input, []string{"cursor"}, nil)
	if err != nil || preview[0].Status != "unchanged" {
		t.Fatalf("unchanged: %#v %v", preview, err)
	}
	changed := input
	changed.Command = "new"
	token, preview, err = p.Preview(ctx, "owner", changed, []string{"cursor"}, nil)
	if err != nil || preview[0].Status != "update" {
		t.Fatalf("update: %#v %v", preview, err)
	}
	if err := os.WriteFile(path, []byte(`{"mcpServers":{"example":{"command":"external"}}}`), 0600); err != nil {
		t.Fatal(err)
	}
	result, err = p.Apply(ctx, token, "owner", changed)
	if err != nil || result[0].Status != "conflict" {
		t.Fatalf("stale file: %#v %v", result, err)
	}
	_, preview, err = p.Preview(ctx, "owner", changed, []string{"cursor"}, nil)
	if err != nil || preview[0].Status != "modified" {
		t.Fatalf("external change: %#v %v", preview, err)
	}
	takeoverToken, preview, err := p.Preview(ctx, "owner", changed, []string{"cursor"}, []string{"cursor"})
	if err != nil || takeoverToken == "" || preview[0].Status != "takeover" {
		t.Fatalf("explicit takeover: %#v %v", preview, err)
	}
	result, err = p.Apply(ctx, takeoverToken, "owner", changed)
	if err != nil || result[0].Status != "complete" {
		t.Fatalf("takeover apply: %#v %v", result, err)
	}
	if _, err := p.Apply(ctx, token, "owner", changed); !errors.Is(err, service.ErrConflict) {
		t.Fatalf("replay: %v", err)
	}
}

func TestPlannerRequiresExplicitTakeover(t *testing.T) {
	ctx := context.Background()
	writer, dir := writerFixture(t)
	path := filepath.Join(dir, "config.json")
	if err := os.WriteFile(path, []byte(`{"mcpServers":{"example":{"command":"old"}}}`), 0600); err != nil {
		t.Fatal(err)
	}
	p := Planner{Writer: writer, Sources: []Source{{Client: "cursor", Path: path}}}
	input := service.McpInput{Name: "example", Transport: "stdio", Command: "new"}
	token, preview, err := p.Preview(ctx, "owner", input, []string{"cursor"}, nil)
	if err != nil || token != "" || preview[0].Status != "unmanaged" {
		t.Fatalf("unmanaged: %q %#v %v", token, preview, err)
	}
	token, preview, err = p.Preview(ctx, "owner", input, []string{"cursor"}, []string{"cursor"})
	if err != nil || token == "" || preview[0].Status != "takeover" {
		t.Fatalf("takeover: %q %#v %v", token, preview, err)
	}
	input.Command = "changed after preview"
	if _, err := p.Apply(ctx, token, "owner", input); !errors.Is(err, service.ErrConflict) {
		t.Fatalf("stale server: %v", err)
	}
}

func TestPlannerPreviewShowsOnlyChangedFieldNames(t *testing.T) {
	ctx := context.Background()
	writer, dir := writerFixture(t)
	path := filepath.Join(dir, "config.json")
	if err := os.WriteFile(path, []byte(`{"mcpServers":{"example":{"command":"old","env":{"TOKEN":"old-secret"}}}}`), 0600); err != nil {
		t.Fatal(err)
	}
	secret := "new-secret"
	input := service.McpInput{Name: "example", Transport: "stdio", Command: "new", Env: []service.McpVariable{{Name: "TOKEN", Value: &secret}}}
	p := Planner{Writer: writer, Sources: []Source{{Client: "cursor", Path: path}}}
	_, preview, err := p.Preview(ctx, "owner", input, []string{"cursor"}, nil)
	if err != nil || len(preview) != 1 || !reflect.DeepEqual(preview[0].ChangedFields, []string{"command", "env"}) {
		t.Fatalf("changed fields: %#v %v", preview, err)
	}
}

func TestPlannerNewClientFiles(t *testing.T) {
	for _, client := range []string{"codex", "claude", "cursor"} {
		t.Run(client, func(t *testing.T) {
			writer, dir := writerFixture(t)
			path := filepath.Join(dir, "new-config")
			p := Planner{Writer: writer, Sources: []Source{{Client: client, Path: path}}}
			input := service.McpInput{Name: "example", Transport: "stdio", Command: "run"}
			token, preview, err := p.Preview(context.Background(), "owner", input, []string{client}, nil)
			if err != nil || token == "" || preview[0].Status != "add" {
				t.Fatalf("preview: %q %#v %v", token, preview, err)
			}
			results, err := p.Apply(context.Background(), token, "owner", input)
			if err != nil || results[0].Status != "complete" {
				t.Fatalf("apply: %#v %v", results, err)
			}
			_, preview, err = p.Preview(context.Background(), "owner", input, []string{client}, nil)
			if err != nil || preview[0].Status != "unchanged" {
				t.Fatalf("again: %#v %v", preview, err)
			}
		})
	}
}

func TestKeepConflictPreservesFileAndStillDetectsChanges(t *testing.T) {
	ctx := context.Background()
	writer, dir := writerFixture(t)
	path := filepath.Join(dir, "config.json")
	p := Planner{Writer: writer, Sources: []Source{{Client: "cursor", Path: path}}}
	input := service.McpInput{Name: "example", Transport: "stdio", Command: "run"}
	token, _, err := p.Preview(ctx, "owner", input, []string{"cursor"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	result, err := p.Apply(ctx, token, "owner", input)
	if err != nil || result[0].Status != "complete" {
		t.Fatalf("apply: %#v %v", result, err)
	}
	original, err := writer.Journal.Operation(ctx, result[0].OperationID)
	if err != nil {
		t.Fatal(err)
	}
	id, err := uuid.NewV7()
	if err != nil {
		t.Fatal(err)
	}
	op := model.McpSyncOperationSnapshot{ID: model.McpSyncOperationID(id.String()), PathKey: original.PathKey, TargetPath: path, EntryName: "example", ServerId: "owner", EntryDigest: original.EntryDigest, BeforeDigest: digest([]byte("before")), AfterDigest: digest([]byte("after"))}
	if err := writer.Journal.Prepare(ctx, op, nil); err != nil {
		t.Fatal(err)
	}
	if err := writer.Journal.Finish(ctx, id.String(), "conflict"); err != nil {
		t.Fatal(err)
	}
	changed := []byte(`{"mcpServers":{"example":{"command":"manual"}}}`)
	if err := os.WriteFile(path, changed, 0600); err != nil {
		t.Fatal(err)
	}
	if err := p.KeepConflict(ctx, "other", "cursor", id.String()); !errors.Is(err, service.ErrConflict) {
		t.Fatalf("wrong owner: %v", err)
	}
	if err := p.KeepConflict(ctx, "owner", "cursor", id.String()); err != nil {
		t.Fatal(err)
	}
	actual, _ := os.ReadFile(path)
	if string(actual) != string(changed) {
		t.Fatal("file changed while keeping conflict")
	}
	_, preview, err := p.Preview(ctx, "owner", input, []string{"cursor"}, nil)
	if err != nil || preview[0].Status != "modified" {
		t.Fatalf("preview: %#v %v", preview, err)
	}
}

func TestHistoryLoadsOlderRecordsWithoutDuplicates(t *testing.T) {
	ctx := context.Background()
	writer, dir := writerFixture(t)
	path := filepath.Join(dir, "config.json")
	for i := 0; i < 53; i++ {
		id, err := uuid.NewV7()
		if err != nil {
			t.Fatal(err)
		}
		op := model.McpSyncOperationSnapshot{ID: model.McpSyncOperationID(id.String()), ServerId: "owner", PathKey: digest([]byte(path)), TargetPath: path, EntryName: "example", EntryDigest: "same", AfterDigest: "after"}
		if err := writer.Journal.Prepare(ctx, op, nil); err != nil {
			t.Fatal(err)
		}
		if err := writer.Journal.Finish(ctx, id.String(), "complete"); err != nil {
			t.Fatal(err)
		}
	}
	p := Planner{Writer: writer, Sources: []Source{{Client: "cursor", Path: path}}}
	first, next, err := p.History(ctx, "owner", "")
	if err != nil || len(first) != 50 || next == "" {
		t.Fatalf("first page: %d %q %v", len(first), next, err)
	}
	second, last, err := p.History(ctx, "owner", next)
	if err != nil || len(second) != 3 || last != "" {
		t.Fatalf("second page: %d %q %v", len(second), last, err)
	}
	seen := map[string]bool{}
	for _, row := range append(first, second...) {
		if seen[row.OperationID] {
			t.Fatalf("duplicate: %s", row.OperationID)
		}
		seen[row.OperationID] = true
	}
}

func TestRemovalOnlyDeletesOwnedUnchangedEntry(t *testing.T) {
	ctx := context.Background()
	writer, dir := writerFixture(t)
	path := filepath.Join(dir, "config.json")
	initial := []byte(`{"mcpServers":{"manual":{"command":"keep"}}}`)
	if err := os.WriteFile(path, initial, 0600); err != nil {
		t.Fatal(err)
	}
	p := Planner{Writer: writer, Sources: []Source{{Client: "cursor", Path: path}}}
	input := service.McpInput{Name: "example", Transport: "stdio", Command: "run"}
	token, _, err := p.Preview(ctx, "owner", input, []string{"cursor"}, nil)
	if err != nil {
		t.Fatal(err)
	}
	result, err := p.Apply(ctx, token, "owner", input)
	if err != nil || result[0].Status != "complete" {
		t.Fatalf("sync: %#v %v", result, err)
	}
	synced, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	changed := []byte(`{"mcpServers":{"manual":{"command":"keep"},"example":{"command":"external"}}}`)
	if err := os.WriteFile(path, changed, 0600); err != nil {
		t.Fatal(err)
	}
	token, preview, err := p.PreviewRemoval(ctx, "owner", input, []string{"cursor"})
	if err != nil || token != "" || preview[0].Status != "modified" {
		t.Fatalf("modified: %#v %v", preview, err)
	}
	if err := os.WriteFile(path, synced, 0600); err != nil {
		t.Fatal(err)
	}
	token, preview, err = p.PreviewRemoval(ctx, "owner", input, []string{"cursor"})
	if err != nil || token == "" || preview[0].Status != "remove" {
		t.Fatalf("remove preview: %#v %v", preview, err)
	}
	result, err = p.Apply(ctx, token, "owner", input)
	if err != nil || result[0].Status != "complete" {
		t.Fatalf("remove: %#v %v", result, err)
	}
	candidates, err := Read(Source{Client: "cursor", Path: path})
	if err != nil || len(candidates) != 1 || candidates[0].Name != "manual" {
		t.Fatalf("remaining: %#v %v", candidates, err)
	}
	if _, err := writer.Journal.Target(ctx, digest([]byte(path)), input.Name); !errors.Is(err, repo.ErrNotFound) {
		t.Fatalf("ownership remains: %v", err)
	}
	if _, err := p.Restore(ctx, "owner", "cursor", result[0].OperationID); err != nil {
		t.Fatal(err)
	}
}
