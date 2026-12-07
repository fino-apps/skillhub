package main

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/dao"
	sqlitemodel "github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/model/sqlite"
	"github.com/fino-io/core/go/fino/core"
	"github.com/fino-io/finokit/db"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func TestMCPProcess(t *testing.T) {
	if os.Getenv("SKILLHUB_MCP_TEST_PROCESS") == "1" {
		if err := run(context.Background(), os.Getenv("SKILLHUB_DATA_DIR")); err != nil {
			os.Exit(1)
		}
		os.Exit(0)
	}

	dir := t.TempDir()
	provider, err := db.NewWithConfig(&db.Config{Driver: db.SqliteDriver, DSN: filepath.Join(dir, "catalog.db")})
	if err != nil {
		t.Fatal(err)
	}
	for _, migrate := range []func(db.Provider) error{dao.AutoMigrateSkill, dao.AutoMigrateSkillTag, dao.AutoMigrateSkillVersion, dao.AutoMigrateMcpAccessSettings} {
		if err := migrate(provider); err != nil {
			t.Fatal(err)
		}
	}
	now := core.Now()
	versionID := "018f7ca2-6813-7000-8000-000000000003"
	source := filepath.Join(dir, "source")
	if err := os.MkdirAll(source, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(source, "SKILL.md"), []byte("---\nname: example\n---\n"), 0600); err != nil {
		t.Fatal(err)
	}
	archive, digest, err := service.Archive(source)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(dir, "snapshots"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "snapshots", versionID+".zip"), archive, 0600); err != nil {
		t.Fatal(err)
	}
	if err := provider.NewSession(context.Background()).Create(&sqlitemodel.Skill{ID: model.SkillID("018f7ca2-6813-7000-8000-000000000001"), Name: "example", DefaultVersionId: versionID, CreateTime: now, UpdateTime: now}).Error; err != nil {
		t.Fatal(err)
	}
	if err := provider.NewSession(context.Background()).Create(&sqlitemodel.SkillVersion{ID: model.SkillVersionID(versionID), SkillId: "018f7ca2-6813-7000-8000-000000000001", Name: "example", ContentDigest: digest, CreateTime: now, UpdateTime: now}).Error; err != nil {
		t.Fatal(err)
	}
	if err := provider.Close(); err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestMCPProcess$")
	cmd.Env = append(os.Environ(), "SKILLHUB_MCP_TEST_PROCESS=1", "SKILLHUB_DATA_DIR="+dir)
	client := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "1"}, nil)
	session, err := client.Connect(ctx, &mcp.CommandTransport{Command: cmd}, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer session.Close()
	response, err := session.CallTool(ctx, &mcp.CallToolParams{Name: "search_skills", Arguments: map[string]any{"keyword": "example"}})
	if err != nil || response.IsError {
		t.Fatalf("search: %#v %v", response, err)
	}
	if !strings.Contains(response.Content[0].(*mcp.TextContent).Text, "example") {
		t.Fatalf("missing skill: %#v", response)
	}
	missing, err := session.CallTool(ctx, &mcp.CallToolParams{Name: "get_skill", Arguments: map[string]any{"skillId": "018f7ca2-6813-7000-8000-000000000002"}})
	if err != nil || !missing.IsError {
		t.Fatalf("missing skill: %#v %v", missing, err)
	}
	if _, err := session.ListTools(ctx, nil); err != nil {
		t.Fatalf("protocol stream corrupted after database error: %v", err)
	}
	detail, err := session.CallTool(ctx, &mcp.CallToolParams{Name: "get_skill", Arguments: map[string]any{"skillId": "018f7ca2-6813-7000-8000-000000000001"}})
	if err != nil || detail.IsError {
		t.Fatalf("detail: %#v %v", detail, err)
	}
	var view struct {
		Revision string `json:"revision"`
	}
	if err := json.Unmarshal([]byte(detail.Content[0].(*mcp.TextContent).Text), &view); err != nil || view.Revision == "" {
		t.Fatalf("revision: %#v %v", view, err)
	}
	args := map[string]any{"changes": []any{map[string]any{"skillId": "018f7ca2-6813-7000-8000-000000000001", "revision": view.Revision, "category": "docs"}}}
	write, err := session.CallTool(ctx, &mcp.CallToolParams{Name: "organize_skill_metadata", Arguments: args})
	if err != nil || !write.IsError {
		t.Fatalf("disabled write: %#v %v", write, err)
	}
	provider, err = db.NewWithConfig(&db.Config{Driver: db.SqliteDriver, DSN: filepath.Join(dir, "catalog.db")})
	if err != nil {
		t.Fatal(err)
	}
	defer provider.Close()
	if err := provider.NewSession(ctx).Exec("INSERT INTO mcp_access_settings (id, schema_version, metadata_write_enabled) VALUES ('local', 1, 1)").Error; err != nil {
		t.Fatal(err)
	}
	write, err = session.CallTool(ctx, &mcp.CallToolParams{Name: "organize_skill_metadata", Arguments: args})
	if err != nil || write.IsError {
		t.Fatalf("enabled write: %#v %v", write, err)
	}
	if err := provider.NewSession(ctx).Exec("UPDATE mcp_access_settings SET metadata_write_enabled = 0 WHERE id = 'local'").Error; err != nil {
		t.Fatal(err)
	}
	write, err = session.CallTool(ctx, &mcp.CallToolParams{Name: "organize_skill_metadata", Arguments: args})
	if err != nil || !write.IsError {
		t.Fatalf("revoked write: %#v %v", write, err)
	}
}
