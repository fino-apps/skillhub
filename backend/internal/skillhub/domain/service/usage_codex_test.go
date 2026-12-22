package service

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestCodexIndirectSkillReadsRequireMatchingToolResult(t *testing.T) {
	home := t.TempDir()
	logDir := filepath.Join(home, ".codex", "sessions")
	if err := os.MkdirAll(logDir, 0o755); err != nil {
		t.Fatal(err)
	}
	logPath := filepath.Join(logDir, "session.jsonl")
	now := time.Now()
	stamp := now.UTC().Format(time.RFC3339Nano)
	line := func(kind, id, fields string) string {
		return fmt.Sprintf(`{"type":"response_item","timestamp":%q,"payload":{"type":%q,"call_id":%q,%s}}`+"\n", stamp, kind, id, fields)
	}
	call := func(id, script string) string {
		return line("custom_tool_call", id, fmt.Sprintf(`"name":"exec","input":%q`, script))
	}
	result := func(id, output string) string {
		return line("custom_tool_call_output", id, fmt.Sprintf(`"output":[{"type":"input_text","text":%q}]`, output))
	}
	doc := func(name string) string {
		return "---\nname: " + name + "\ndescription: An example.\n---\n\n# Instructions\n"
	}
	wrapper := func(command string) string {
		commandJSON, _ := json.Marshal(command)
		return `await eval(load("sh"))(` + string(commandJSON) + ")"
	}
	python := `python3 -c 'from pathlib import Path; print(Path("/tmp/third/SKILL.md").read_text())'`
	body := "Read the workspace configuration before changing the service.\n" +
		"Keep fixture files scoped to the current integration test.\n" +
		"Compare the response fields against the stored records.\n" +
		"Run the smallest local test that covers the changed behavior.\n"
	partialPath := filepath.Join(home, "partial", "SKILL.md")
	if err := os.MkdirAll(filepath.Dir(partialPath), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(partialPath, []byte(doc("partial")+body), 0o644); err != nil {
		t.Fatal(err)
	}
	log := call("brace", wrapper("cat /tmp/{first,second}/SKILL.md")) +
		call("python", wrapper(python)) +
		call("partial", wrapper("tail -4 "+partialPath)) +
		call("only-path", wrapper("tail -4 "+partialPath)) + result("only-path", partialPath) +
		call("echo", wrapper(`echo 'cat /tmp/noise/SKILL.md'`)) + result("echo", doc("noise")) +
		call("missing", wrapper("cat /tmp/missing/SKILL.md")) + result("missing", "No such file: /tmp/missing/SKILL.md") +
		call("wrong-doc", wrapper("cat /tmp/wrong/SKILL.md")) + result("wrong-doc", doc("different")) +
		result("unpaired", doc("third"))
	if err := os.WriteFile(logPath, []byte(log), 0o644); err != nil {
		t.Fatal(err)
	}

	ctx := context.Background()
	service := NewUsageService(UsageServiceDeps{
		Store:   newMemoryUsageStore(),
		HomeDir: home,
		Now:     func() time.Time { return now },
	})
	if _, err := service.UpdateSettings(ctx, true, []string{"codex"}, 30); err != nil {
		t.Fatal(err)
	}
	if scan, err := service.Scan(ctx, false); err != nil || scan.NewEvents != 0 {
		t.Fatalf("scan before paired outputs: %+v, %v", scan, err)
	}

	log += result("brace", doc("first")+doc("second")) + result("python", doc("third")) + result("partial", body)
	if err := os.WriteFile(logPath, []byte(log), 0o644); err != nil {
		t.Fatal(err)
	}
	if scan, err := service.Scan(ctx, false); err != nil || scan.NewEvents != 4 {
		t.Fatalf("scan after paired outputs: %+v, %v", scan, err)
	}
	if scan, err := service.Scan(ctx, true); err != nil || scan.Settings.TotalEvents != 4 {
		t.Fatalf("rebuild after paired outputs: %+v, %v", scan, err)
	}
}

func TestCodexCompletedExecutionProvesOnlySpecificReads(t *testing.T) {
	now := time.Now().UTC()
	stamp := now.Format(time.RFC3339Nano)
	path := "/tmp/verified/SKILL.md"
	doc := "---\nname: verified\ndescription: Example.\n---\n"
	type readTest struct {
		name    string
		command string
		output  string
		status  string
		exit    int
		want    int
	}
	tests := []readTest{
		{
			name:    "silent headless read",
			command: "cat " + path + " >/dev/null",
			status:  "completed",
			want:    1,
		},
		{
			name:    "straight-line Python",
			command: `python3 -c 'from pathlib import Path; data = Path("/tmp/verified/SKILL.md").read_bytes()'`,
			status:  "completed",
			want:    1,
		},
		{
			name:    "shell text mention",
			command: "echo 'cat " + path + "'",
			status:  "completed",
		},
		{
			name:    "Python text mention",
			command: `python3 -c 'print("/tmp/verified/SKILL.md")'`,
			status:  "completed",
		},
		{
			name:    "only writes script",
			command: "cat >/tmp/check.py <<'PY'\nfrom pathlib import Path\nPath(\"/tmp/verified/SKILL.md\").read_bytes()\nPY\n",
			status:  "completed",
		},
		{
			name:    "unreached command",
			command: "false && cat " + path + "; true",
			status:  "completed",
		},
		{
			name:    "failure with masked exit",
			command: "cat " + path + " | head -1",
			status:  "completed",
			output:  "cat: " + path + ": No such file or directory",
		},
		{
			name:    "failed despite document",
			command: "cat " + path,
			status:  "failed",
			exit:    1,
			output:  doc,
		},
		{
			name:    "canceled despite zero exit",
			command: "cat " + path,
			status:  "canceled",
		},
		{
			name:    "complex command with document",
			command: "pwd; cat " + path,
			status:  "completed",
			output:  doc,
			want:    1,
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			state := usageParseState{SessionID: "test"}
			line := fmt.Sprintf(`{"timestamp":%q,"type":"event_msg","payload":{"type":"item_completed","started_at_ms":%d,"item":{"id":"exec-test","type":"CommandExecution","command":["/bin/zsh","-lc",%q],"status":%q,"exit_code":%d,"cwd":"file:///tmp","aggregated_output":%q}}}`,
				stamp, now.UnixMilli(), tc.command, tc.status, tc.exit, tc.output)
			parseCodexUsageLine(line, &state)
			parseCodexUsageLine(line, &state)
			if hits := state.codexReconciledHits(); len(hits) != tc.want {
				t.Fatalf("got %+v, want %d reads", hits, tc.want)
			}
		})
	}

	t.Run("direct call followed by failure", func(t *testing.T) {
		state := usageParseState{SessionID: "test"}
		args := `{"cmd":"cat /tmp/verified/SKILL.md"}`
		parseCodexUsageLine(fmt.Sprintf(`{"timestamp":%q,"type":"response_item","payload":{"type":"function_call","call_id":"read","name":"exec_command","arguments":%q}}`, stamp, args), &state)
		failure := "Chunk ID: test\nProcess exited with code 1\nOutput:\ncat: file not found"
		parseCodexUsageLine(fmt.Sprintf(`{"timestamp":%q,"type":"response_item","payload":{"type":"function_call_output","call_id":"read","output":%q}}`, stamp, failure), &state)
		if hits := state.codexReconciledHits(); len(hits) != 0 {
			t.Fatalf("failed direct read counted: %+v", hits)
		}
	})

	t.Run("keeps the same ID when the process arrives before the response", func(t *testing.T) {
		state := usageParseState{SessionID: "test"}
		input := `await eval(load("sh"))("cat /tmp/verified/SKILL.md")`
		parseCodexUsageLine(fmt.Sprintf(`{"timestamp":%q,"type":"response_item","payload":{"type":"custom_tool_call","call_id":"parent","name":"exec","input":%q}}`, stamp, input), &state)
		parseCodexUsageLine(fmt.Sprintf(`{"timestamp":%q,"type":"event_msg","payload":{"type":"item_completed","started_at_ms":%d,"item":{"id":"child","type":"CommandExecution","command":["cat",%q],"status":"completed","exit_code":0}}}`, now.Add(time.Second).Format(time.RFC3339Nano), now.UnixMilli(), path), &state)
		if hits := state.codexReconciledHits(); len(hits) != 1 || hits[0].EventKey != "parent" {
			t.Fatalf("unexpected reads before response: %+v", hits)
		}

		parseCodexUsageLine(fmt.Sprintf(`{"timestamp":%q,"type":"response_item","payload":{"type":"custom_tool_call_output","call_id":"parent","output":%q}}`, now.Add(2*time.Second).Format(time.RFC3339Nano), doc), &state)
		if hits := state.codexReconciledHits(); len(hits) != 1 || hits[0].EventKey != "parent" {
			t.Fatalf("unexpected reads after response: %+v", hits)
		}
	})
}

func TestCodexIncrementalScanWaitsForDirectReadConfirmation(t *testing.T) {
	home := t.TempDir()
	logDir := filepath.Join(home, ".codex", "sessions")
	if err := os.MkdirAll(logDir, 0o755); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(logDir, "session.jsonl")
	now := time.Now().UTC()
	stamp := now.Format(time.RFC3339Nano)
	line := func(kind, id, fields string) string {
		return fmt.Sprintf(`{"type":"response_item","timestamp":%q,"payload":{"type":%q,"call_id":%q,%s}}`+"\n", stamp, kind, id, fields)
	}
	call := func(id, command string) string {
		args, err := json.Marshal(map[string]string{"cmd": command})
		if err != nil {
			t.Fatal(err)
		}
		return line("function_call", id, fmt.Sprintf(`"name":"exec_command","arguments":%q`, args))
	}
	output := func(id, message string) string {
		return line("function_call_output", id, fmt.Sprintf(`"output":%q`, message))
	}
	log := call("failed", "cat /tmp/missing/SKILL.md") +
		call("success", "cat /tmp/confirmed/SKILL.md >/dev/null") +
		call("skipped", "false && cat /tmp/unreached/SKILL.md; true")

	ctx := context.Background()
	svc := NewUsageService(UsageServiceDeps{
		Store:   newMemoryUsageStore(),
		HomeDir: home,
		Now:     func() time.Time { return now },
	})
	if _, err := svc.UpdateSettings(ctx, true, []string{"codex"}, 30); err != nil {
		t.Fatal(err)
	}
	checkScan := func(wantNew, wantTotal int) {
		t.Helper()
		if err := os.WriteFile(path, []byte(log), 0o644); err != nil {
			t.Fatal(err)
		}
		result, err := svc.Scan(ctx, false)
		if err != nil || result.NewEvents != wantNew || result.Settings.TotalEvents != int64(wantTotal) {
			t.Fatalf("scan: %+v, %v; want new=%d total=%d", result, err, wantNew, wantTotal)
		}
	}
	checkScan(0, 0)

	log += output("failed", "Process exited with code 1\ncat: file not found") +
		output("success", "Process exited with code 0") +
		output("skipped", "Process exited with code 0")
	checkScan(1, 1)
	checkScan(0, 1)
}
