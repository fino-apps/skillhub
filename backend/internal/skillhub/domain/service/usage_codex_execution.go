package service

import (
	"cmp"
	"encoding/json"
	"net/url"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"mvdan.cc/sh/v3/expand"
	"mvdan.cc/sh/v3/syntax"
)

type codexCall struct {
	started    int64
	ended      int64
	hits       []rawUsageHit
	candidates []rawUsageHit
	simpleRead bool
	wrapped    bool
}

type codexExecution struct {
	started int64
	hits    []rawUsageHit
	failed  []rawUsageHit
}

func (s *usageParseState) recordCodexExecution(entry codexLogEntry) {
	var event struct {
		Started int64 `json:"started_at_ms"`
		Item    struct {
			Type     string   `json:"type"`
			ID       string   `json:"id"`
			Status   string   `json:"status"`
			Cwd      string   `json:"cwd"`
			ExitCode *int     `json:"exit_code"`
			Command  []string `json:"command"`
			Output   string   `json:"aggregated_output"`
		} `json:"item"`
	}
	if json.Unmarshal(entry.Payload, &event) != nil || event.Item.Type != "CommandExecution" || event.Item.ID == "" {
		return
	}
	item := event.Item
	if item.ExitCode == nil && item.Status == "completed" {
		return
	}
	command := codexExecutedShell(item.Command)
	if !strings.Contains(command, "SKILL.md") {
		return
	}

	reads, scripts := codexShellSkillReads(command, s.HomeDir)
	output := []string{strings.ReplaceAll(item.Output, "\r\n", "\n")}
	names := codexOutputSkillNames(output)
	silent := codexSilentReads(command, reads, scripts, s.HomeDir)

	cwd := item.Cwd
	if parsed, err := url.Parse(cwd); err == nil && parsed.Scheme == "file" && parsed.Host == "" {
		cwd = parsed.Path
	}
	stamp := event.Started / 1000
	if stamp <= 0 {
		stamp = parseLogTimestamp(entry.Timestamp)
	}

	result := codexExecution{started: event.Started}
	for _, path := range append(reads, scripts...) {
		if !isSkillMarkdownPath(path) {
			continue
		}
		if filepath.IsAbs(cwd) && !filepath.IsAbs(path) {
			path = filepath.Join(cwd, path)
		}
		name := skillNameFromPath(path)
		hit := s.hit(name, filepath.Clean(path), stamp)
		hit.EventKey = "execution:" + item.ID

		if item.Status != "completed" || *item.ExitCode != 0 {
			result.failed = append(result.failed, hit)
		} else if silent || names[strings.ToLower(name)] || codexOutputMatchesSkill(output, hit, s.HomeDir) {
			result.hits = append(result.hits, hit)
		}
	}
	if len(result.hits)+len(result.failed) == 0 {
		return
	}
	if s.codexExecutions == nil {
		s.codexExecutions = make(map[string]codexExecution)
	}
	s.codexExecutions[item.ID] = result
}

func codexExecutedShell(argv []string) string {
	if len(argv) == 0 {
		return ""
	}
	switch filepath.Base(argv[0]) {
	case "sh", "bash", "zsh":
		if len(argv) == 3 && (argv[1] == "-c" || argv[1] == "-lc") {
			return argv[2]
		}
		return ""
	}

	words := make([]string, 0, len(argv))
	for _, arg := range argv {
		word, err := syntax.Quote(arg, syntax.LangBash)
		if err != nil {
			return ""
		}
		words = append(words, word)
	}
	return strings.Join(words, " ")
}

var codexStraightLinePython = regexp.MustCompile(`^\s*(?:from pathlib import Path[;\n]\s*)?(?:[a-zA-Z_]\w*\s*=\s*)?(?:Path\(["'][^"'\r\n]+["']\)\s*\.read_(?:text|bytes)\(\)|open\(["'][^"'\r\n]+["'](?:,\s*["']r[b]?["'])?\)\s*\.read\(\))\s*;?\s*$`)

// Exit zero proves these small reads ran. Compound commands and arbitrary scripts
// can succeed without reaching a particular read, so they need output evidence.
func codexSilentReads(command string, reads, scripts []string, homeDir string) bool {
	if len(reads)+len(scripts) == 0 {
		return false
	}
	file, err := syntax.NewParser(syntax.Variant(syntax.LangBash)).Parse(strings.NewReader(command), "")
	if err != nil || len(file.Stmts) != 1 {
		return false
	}
	stmt := file.Stmts[0]
	call, ok := stmt.Cmd.(*syntax.CallExpr)
	if !ok || stmt.Negated || stmt.Background || len(call.Args) < 2 || len(call.Assigns) != 0 {
		return false
	}
	config := &expand.Config{
		Env:     expand.ListEnviron("HOME=" + homeDir),
		NoUnset: true,
	}
	switch filepath.Base(call.Args[0].Lit()) {
	case "cat":
		for i, word := range call.Args[1:] {
			if i == 0 && word.Lit() == "--" {
				continue
			}
			path, err := expand.Literal(config, word)
			if err != nil || strings.HasPrefix(path, "-") || !isSkillMarkdownPath(path) {
				return false
			}
		}
		return len(reads) > 0
	case "python", "python3":
		if len(scripts) != 1 {
			return false
		}
		if len(call.Args) == 3 && call.Args[1].Lit() == "-c" {
			code, err := expand.Literal(config, call.Args[2])
			return err == nil && codexStraightLinePython.MatchString(code)
		}
		if len(call.Args) == 2 && call.Args[1].Lit() == "-" && len(stmt.Redirs) == 1 && stmt.Redirs[0].Hdoc != nil {
			code, err := expand.Literal(config, stmt.Redirs[0].Hdoc)
			return err == nil && codexStraightLinePython.MatchString(code)
		}
	}
	return false
}

func (s *usageParseState) codexReconciledHits() []rawUsageHit {
	// Reconcile process and response records from the same call only. Keep an
	// existing response ID when it confirms the same read as a completed process.
	type processRead struct {
		hit     rawUsageHit
		started int64
	}
	covered := make(map[*codexCall][]processRead)
	failed := make(map[*codexCall][]rawUsageHit)
	var hits []rawUsageHit
	for id, execution := range s.codexExecutions {
		call := s.codexExecutionCall(id, execution.started)
		if call == nil {
			hits = append(hits, execution.hits...)
			continue
		}
		failed[call] = append(failed[call], execution.failed...)
		for _, hit := range execution.hits {
			reads := covered[call]
			if !slices.ContainsFunc(reads, func(read processRead) bool {
				return read.hit.EventKey == hit.EventKey && read.hit.SkillFilePath == hit.SkillFilePath
			}) {
				covered[call] = append(reads, processRead{
					hit:     hit,
					started: execution.started,
				})
			}
		}
	}
	for _, call := range s.codexCalls {
		reads := covered[call]
		slices.SortFunc(reads, func(a, b processRead) int {
			if order := cmp.Compare(a.started, b.started); order != 0 {
				return order
			}
			return strings.Compare(a.hit.EventKey, b.hit.EventKey)
		})
		for _, hit := range call.hits {
			match := slices.IndexFunc(reads, func(read processRead) bool {
				return codexSameRead(read.hit, hit)
			})
			if match >= 0 {
				hits = append(hits, hit)
				reads = slices.Delete(reads, match, match+1)
			} else if !slices.ContainsFunc(failed[call], func(read rawUsageHit) bool { return codexSameRead(read, hit) }) {
				hits = append(hits, hit)
			}
		}
		// If execution evidence arrives first, use the same event identity
		// that a later successful response will use.
		for _, candidate := range call.candidates {
			if slices.ContainsFunc(call.hits, func(hit rawUsageHit) bool {
				return hit.SkillFilePath == candidate.SkillFilePath && hit.SkillName == candidate.SkillName
			}) {
				continue
			}
			match := slices.IndexFunc(reads, func(read processRead) bool { return codexSameRead(read.hit, candidate) })
			if match >= 0 {
				hits = append(hits, candidate)
				reads = slices.Delete(reads, match, match+1)
			}
		}
		for _, read := range reads {
			hits = append(hits, read.hit)
		}
	}
	return hits
}

func (s *usageParseState) codexExecutionCall(id string, started int64) *codexCall {
	if parent := s.codexCalls[id]; parent != nil {
		return parent
	}
	if started <= 0 {
		return nil
	}

	var parent *codexCall
	for _, call := range s.codexCalls {
		if call.started <= started && (call.ended == 0 || started <= call.ended) {
			if parent != nil {
				return nil
			}
			parent = call
		}
	}
	return parent
}

func codexSameRead(a, b rawUsageHit) bool {
	// Response paths may be relative to a wrapper's cwd rather than the
	// session cwd. The output independently identifies the skill by name.
	return strings.EqualFold(a.SkillName, b.SkillName)
}
