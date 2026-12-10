package service

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestRecommendationRunnerLifecycle(t *testing.T) {
	projectDir := t.TempDir()

	var submitted atomic.Bool
	var capturedArgs []string
	var capturedStdin string
	var capturedConfig string

	runner := NewRecommendationRunner(RecommendationRunnerDeps{
		EndpointProvider: func() (RecommendationEndpoint, error) {
			return RecommendationEndpoint{
				URL:   "http://127.0.0.1:31201/mcp",
				Token: "test-token",
			}, nil
		},
		Lookup: func(_ context.Context, projectPath string) (ProjectRecommendationRecord, error) {
			if !submitted.Load() {
				return ProjectRecommendationRecord{}, os.ErrNotExist
			}
			return ProjectRecommendationRecord{
				ID:          "rec-123",
				ProjectPath: projectPath,
				UpdateTime:  time.Now().UTC(),
			}, nil
		},
		LookPath: func(name string) (string, error) {
			if name == "claude" {
				return "/usr/local/bin/claude", nil
			}
			return "", os.ErrNotExist
		},
		Exec: func(_ context.Context, dir, _ string, args, _ []string, stdin string) (string, error) {
			if dir != projectDir {
				t.Errorf("expected dir %q, got %q", projectDir, dir)
			}
			capturedArgs = append([]string(nil), args...)
			capturedStdin = stdin
			for i := 0; i < len(args)-1; i++ {
				if args[i] == "--mcp-config" {
					data, err := os.ReadFile(args[i+1])
					if err != nil {
						return "", err
					}
					capturedConfig = string(data)
				}
			}
			submitted.Store(true)
			return "ok", nil
		},
	})
	defer runner.Close()

	agents := runner.AvailableAgents()
	if len(agents) != 1 || agents[0].ID != "claude" {
		t.Fatalf("unexpected agents: %+v", agents)
	}

	task, err := runner.Start(projectDir, "")
	if err != nil {
		t.Fatalf("start failed: %v", err)
	}
	if task.Status != RecommendationTaskRunning || task.Agent != "claude" {
		t.Fatalf("unexpected initial task: %+v", task)
	}

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		tasks := runner.Tasks()
		if len(tasks) == 1 && tasks[0].Status != RecommendationTaskRunning {
			if tasks[0].Status != RecommendationTaskSucceeded {
				t.Fatalf("expected succeeded, got %+v", tasks[0])
			}
			if tasks[0].RecommendationID != "rec-123" {
				t.Fatalf("expected rec-123, got %q", tasks[0].RecommendationID)
			}
			if !strings.Contains(capturedConfig, "Bearer test-token") || !strings.Contains(capturedConfig, "http://127.0.0.1:31201/mcp") {
				t.Fatalf("expected injected mcp config, got %q", capturedConfig)
			}
			if len(capturedArgs) == 0 || !strings.Contains(capturedStdin, projectDir) {
				t.Fatalf("expected cli args and stdin prompt, args=%v stdin=%q", capturedArgs, capturedStdin)
			}
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("timed out waiting for recommendation task to finish")
}

func TestRecommendationRunnerCancel(t *testing.T) {
	projectDir := t.TempDir()
	started := make(chan struct{})

	runner := NewRecommendationRunner(RecommendationRunnerDeps{
		EndpointProvider: func() (RecommendationEndpoint, error) {
			return RecommendationEndpoint{
				URL:   "http://127.0.0.1:31201/mcp",
				Token: "tok",
			}, nil
		},
		LookPath: func(name string) (string, error) {
			if name == "codex" {
				return "/usr/local/bin/codex", nil
			}
			return "", os.ErrNotExist
		},
		Exec: func(ctx context.Context, _ string, _ string, _, _ []string, _ string) (string, error) {
			close(started)
			<-ctx.Done()
			return "", ctx.Err()
		},
	})
	defer runner.Close()

	if _, err := runner.Start(projectDir, "codex"); err != nil {
		t.Fatalf("start failed: %v", err)
	}
	<-started

	if err := runner.Cancel(projectDir); err != nil {
		t.Fatalf("cancel failed: %v", err)
	}

	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		tasks := runner.Tasks()
		if len(tasks) == 1 && tasks[0].Status != RecommendationTaskRunning {
			if tasks[0].Status != RecommendationTaskCancelled {
				t.Fatalf("expected cancelled, got %+v", tasks[0])
			}
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("timed out waiting for cancellation")
}

func TestBuildCodexAgentInvocationUsesEnvToken(t *testing.T) {
	projectDir := filepath.Join("/tmp", "my-brew")
	args, extraEnv, stdin, cleanup, err := buildAgentInvocation("codex", projectDir, RecommendationEndpoint{
		URL:   "http://127.0.0.1:31201/mcp",
		Token: "secret-tok",
	}, "analyze")
	if err != nil {
		t.Fatalf("buildAgentInvocation failed: %v", err)
	}
	if cleanup != nil {
		cleanup()
	}

	joined := strings.Join(args, " ")
	if !strings.Contains(joined, "--sandbox read-only") {
		t.Fatalf("expected read-only sandbox, got %q", joined)
	}
	if !strings.Contains(joined, `mcp_servers.skillhub.url="http://127.0.0.1:31201/mcp"`) {
		t.Fatalf("expected mcp url injection, got %q", joined)
	}
	if !strings.Contains(joined, `mcp_servers.skillhub.bearer_token_env_var="SKILLHUB_MCP_TOKEN"`) {
		t.Fatalf("expected bearer_token_env_var config, got %q", joined)
	}
	if strings.Contains(joined, "secret-tok") {
		t.Fatalf("token must not appear in CLI args: %q", joined)
	}
	if len(extraEnv) != 1 || extraEnv[0] != "SKILLHUB_MCP_TOKEN=secret-tok" {
		t.Fatalf("expected token in extraEnv, got %+v", extraEnv)
	}
	if stdin != "analyze" {
		t.Fatalf("expected prompt via stdin, got %q", stdin)
	}
}

func TestBuildChildEnvPrependsBinaryDirAndDeduplicates(t *testing.T) {
	env := buildChildEnv(
		[]string{"HOME=/Users/dev", "PATH=/usr/bin:/usr/local/bin"},
		"/Users/dev/.nvm/versions/node/v20/bin",
		[]string{"SKILLHUB_MCP_TOKEN=abc"},
	)

	var pathVal string
	var hasToken bool
	for _, entry := range env {
		if strings.HasPrefix(entry, "PATH=") {
			pathVal = strings.TrimPrefix(entry, "PATH=")
		}
		if entry == "SKILLHUB_MCP_TOKEN=abc" {
			hasToken = true
		}
	}
	if !hasToken {
		t.Fatalf("expected extraEnv token in %+v", env)
	}
	expectedPath := strings.Join([]string{
		"/Users/dev/.nvm/versions/node/v20/bin",
		"/opt/homebrew/bin",
		"/usr/local/bin",
		"/usr/bin",
	}, string(os.PathListSeparator))
	if pathVal != expectedPath {
		t.Fatalf("expected PATH %q, got %q", expectedPath, pathVal)
	}
}

func TestLimitedBufferConcurrentWrites(t *testing.T) {
	var buf limitedBuffer
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for j := 0; j < 200; j++ {
				_, _ = buf.Write([]byte("line-output-0123456789\n"))
			}
		}()
	}
	wg.Wait()

	out := buf.String()
	if len(out) == 0 || len(out) > maxCapturedCommandOutput {
		t.Fatalf("unexpected captured length: %d", len(out))
	}
}

func TestBuildRecommendationPromptCustomGuidance(t *testing.T) {
	template := RecommendationPromptTemplate()
	if !strings.Contains(template, RecommendationPromptProjectPlaceholder) {
		t.Fatalf("expected template to contain placeholder %q", RecommendationPromptProjectPlaceholder)
	}
	if !strings.Contains(BuildRecommendationPrompt(""), "当前工作区根目录") {
		t.Fatalf("expected empty project path fallback in prompt")
	}

	prompt := BuildRecommendationPrompt("/tmp/demo")
	for _, want := range []string{
		"/tmp/demo",
		"skillName",
		"existingSkills",
		"软链接",
		"keywords",
		"pageSize: 100",
		"跳过已安装技能",
		"customProposals 留空",
		"AGENTS.md",
		"不要重复推荐项目已有的技能",
	} {
		if !strings.Contains(prompt, want) {
			t.Fatalf("expected prompt to contain %q, got:\n%s", want, prompt)
		}
	}
}

func TestBuildGeminiAgentInvocation(t *testing.T) {
	projectDir := filepath.Join("/tmp", "my-project")
	args, extraEnv, stdin, cleanup, err := buildAgentInvocation("gemini", projectDir, RecommendationEndpoint{
		URL:   "http://127.0.0.1:31201/mcp",
		Token: "secret-tok",
	}, "analyze")
	if err != nil {
		t.Fatalf("buildAgentInvocation failed: %v", err)
	}
	if cleanup != nil {
		cleanup()
	}

	joined := strings.Join(args, " ")
	for _, want := range []string{
		"-p analyze",
		"--approval-mode yolo",
		"--allowed-mcp-server-names skillhub",
	} {
		if !strings.Contains(joined, want) {
			t.Fatalf("expected %q in args %q", want, joined)
		}
	}
	if len(extraEnv) != 1 || extraEnv[0] != "GEMINI_CLI_TRUST_WORKSPACE=true" {
		t.Fatalf("expected trust workspace env, got %+v", extraEnv)
	}
	if stdin != "" {
		t.Fatalf("expected empty stdin, got %q", stdin)
	}
}

func TestSummarizeCommandErrorStripsANSI(t *testing.T) {
	got := summarizeCommandError(errors.New("exit 1"), "\x1b[31mGemini CLI is not running in a trusted directory.\x1b[0m\n")
	if got != "Gemini CLI is not running in a trusted directory." {
		t.Fatalf("unexpected error summary: %q", got)
	}
}
