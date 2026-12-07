package service_test

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	infrarepo "github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo"
	"github.com/fino-io/finokit/pagination"
)

func TestMcpManagerKeepsSecretsWhenEditing(t *testing.T) {
	ctx := context.Background()
	codec, err := pagination.NewCursorCodec([]byte("0123456789abcdef0123456789abcdef"))
	if err != nil {
		t.Fatal(err)
	}
	store := infrarepo.NewMemoryMcpServerRepo(codec)
	manager := service.NewMcpManager(store, nil, nil)
	secret := "private-value"
	input := service.McpInput{Name: "test", Transport: "stdio", Command: "npx", Args: []string{"tool"}, Env: []service.McpVariable{{Name: "TOKEN", Value: &secret}}}
	created, err := manager.Save(ctx, "", input)
	if err != nil {
		t.Fatal(err)
	}
	output, _ := json.Marshal(created)
	if strings.Contains(string(output), secret) || len(created.EnvNames) != 1 || created.EnvNames[0] != "TOKEN" {
		t.Fatalf("unsafe view: %s", output)
	}
	input.Env[0].Value = nil
	updated, err := manager.Save(ctx, created.ID, input)
	if err != nil || updated.Name != "test" {
		t.Fatalf("update: %#v %v", updated, err)
	}
	record, err := store.GetMcpServer(ctx, model.McpServerID(created.ID))
	if err != nil || !strings.Contains(record.EnvJson(), secret) {
		t.Fatalf("secret was not preserved: %v", err)
	}
	servers, err := manager.List(ctx)
	if err != nil || len(servers) != 1 || servers[0].Name != "test" {
		t.Fatalf("list: %#v %v", servers, err)
	}
	if err := manager.Delete(ctx, created.ID); err != nil {
		t.Fatal(err)
	}
	servers, err = manager.List(ctx)
	if err != nil || len(servers) != 0 {
		t.Fatalf("delete: %#v %v", servers, err)
	}
}

func TestMcpManagerRejectsInvalidInputs(t *testing.T) {
	codec, err := pagination.NewCursorCodec([]byte("0123456789abcdef0123456789abcdef"))
	if err != nil {
		t.Fatal(err)
	}
	manager := service.NewMcpManager(infrarepo.NewMemoryMcpServerRepo(codec), nil, nil)
	for _, input := range []service.McpInput{
		{Name: "test", Transport: "stdio"},
		{Name: "test", Transport: "http", URL: "https://example.org/?token=secret"},
		{Name: "test", Transport: "stdio", Command: "tool", Env: []service.McpVariable{{Name: "MISSING"}}},
	} {
		if _, err := manager.Save(context.Background(), "", input); err == nil {
			t.Fatalf("accepted invalid input: %#v", input)
		}
	}
}

type captureMcpTester struct {
	input service.McpConnection
	err   error
}

func (t *captureMcpTester) Test(_ context.Context, input service.McpConnection) ([]service.McpTool, error) {
	t.input = input
	if t.err != nil {
		return nil, t.err
	}
	return []service.McpTool{{Name: "example"}}, nil
}

func TestMcpManagerTestUsesSavedConfiguration(t *testing.T) {
	ctx := context.Background()
	codec, err := pagination.NewCursorCodec([]byte("0123456789abcdef0123456789abcdef"))
	if err != nil {
		t.Fatal(err)
	}
	tester := &captureMcpTester{}
	manager := service.NewMcpManager(infrarepo.NewMemoryMcpServerRepo(codec), tester, nil)
	secret := "private-value"
	created, err := manager.Save(ctx, "", service.McpInput{Name: "test", Transport: "stdio", Command: "tool", Env: []service.McpVariable{{Name: "TOKEN", Value: &secret}}})
	if err != nil {
		t.Fatal(err)
	}
	tools, status, err := manager.Test(ctx, created.ID)
	if err != nil || status != "ok" || len(tools) != 1 || tester.input.Env["TOKEN"] != secret {
		t.Fatalf("test: %#v %s %v", tools, status, err)
	}
	tester.err = context.DeadlineExceeded
	_, status, err = manager.Test(ctx, created.ID)
	if err != nil || status != "timeout" {
		t.Fatalf("timeout: %s %v", status, err)
	}
}

func TestMcpManagerRejectsDuplicateNames(t *testing.T) {
	ctx := context.Background()
	codec, err := pagination.NewCursorCodec([]byte("0123456789abcdef0123456789abcdef"))
	if err != nil {
		t.Fatal(err)
	}
	manager := service.NewMcpManager(infrarepo.NewMemoryMcpServerRepo(codec), nil, nil)
	first, err := manager.Save(ctx, "", service.McpInput{Name: "example", Transport: "stdio", Command: "run"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := manager.Save(ctx, "", service.McpInput{Name: " example ", Transport: "stdio", Command: "other"}); !errors.Is(err, service.ErrConflict) {
		t.Fatalf("duplicate create: %v", err)
	}
	second, err := manager.Save(ctx, "", service.McpInput{Name: "another", Transport: "stdio", Command: "run"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := manager.Save(ctx, second.ID, service.McpInput{Name: "example", Transport: "stdio", Command: "run"}); !errors.Is(err, service.ErrConflict) {
		t.Fatalf("duplicate rename: %v", err)
	}
	if _, err := manager.Save(ctx, first.ID, service.McpInput{Name: "example", Transport: "stdio", Command: "updated"}); err != nil {
		t.Fatalf("same entry update: %v", err)
	}
	if _, err := manager.Save(ctx, first.ID, service.McpInput{Name: "new-name", Transport: "stdio", Command: "run"}); !errors.Is(err, service.ErrConflict) {
		t.Fatalf("rename: %v", err)
	}
}
