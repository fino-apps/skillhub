package service

import (
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"mvdan.cc/sh/v3/expand"
	"mvdan.cc/sh/v3/syntax"
)

type codexLogEntry struct {
	Type      string          `json:"type"`
	Timestamp string          `json:"timestamp"`
	Payload   json.RawMessage `json:"payload"`
}

type codexPayload struct {
	Name             string          `json:"name"`
	CallID           string          `json:"call_id"`
	Type             string          `json:"type"`
	ID               string          `json:"id"`
	SessionID        string          `json:"session_id"`
	Cwd              string          `json:"cwd"`
	Model            string          `json:"model"`
	Effort           string          `json:"effort"`
	Originator       string          `json:"originator"`
	Source           string          `json:"source"`
	Arguments        string          `json:"arguments"`
	Input            string          `json:"input"`
	Output           json.RawMessage `json:"output"`
	BaseInstructions struct {
		Provenance struct {
			Model string `json:"model"`
		} `json:"provenance"`
	} `json:"base_instructions"`
}

func parseCodexUsageLine(line string, state *usageParseState) []rawUsageHit {
	var entry codexLogEntry
	if err := json.Unmarshal([]byte(line), &entry); err != nil {
		return nil
	}

	var payload codexPayload
	if len(entry.Payload) > 0 {
		_ = json.Unmarshal(entry.Payload, &payload)
	}

	if entry.Type == "event_msg" && payload.Type == "item_completed" {
		state.recordCodexExecution(entry)
		return nil
	}

	if cwd := strings.TrimSpace(payload.Cwd); cwd != "" {
		state.Project = filepath.Clean(cwd)
	}
	if m := strings.TrimSpace(payload.Model); m != "" {
		state.Model = m
	} else if m := strings.TrimSpace(payload.BaseInstructions.Provenance.Model); m != "" && state.Model == "" {
		state.Model = m
	}
	if eff := strings.TrimSpace(payload.Effort); eff != "" {
		state.Effort = eff
	}

	switch entry.Type {
	case "session_meta":
		if sid := strings.TrimSpace(payload.SessionID); sid != "" {
			state.SessionID = sid
		} else if sid := strings.TrimSpace(payload.ID); sid != "" {
			state.SessionID = sid
		}
		if src := strings.TrimSpace(payload.Originator); src != "" {
			state.Source = src
		} else if src := strings.TrimSpace(payload.Source); src != "" {
			state.Source = src
		}
		return nil
	case "turn_context", "token_usage_record":
		return nil
	}

	if entry.Type != "response_item" {
		return nil
	}

	at, _ := time.Parse(time.RFC3339Nano, entry.Timestamp)
	switch payload.Type {
	case "function_call_output", "custom_tool_call_output":
		call := state.codexCalls[payload.CallID]
		if call == nil {
			return nil
		}
		call.ended = at.UnixMilli()
		output, succeeded, failed := codexToolOutput(payload.Output)
		call.hits = nil
		if failed && !call.wrapped {
			return nil
		}
		names := codexOutputSkillNames(output)
		for _, hit := range call.candidates {
			if (succeeded && !failed && call.simpleRead) || names[strings.ToLower(hit.SkillName)] || codexOutputMatchesSkill(output, hit, state.HomeDir) {
				call.hits = append(call.hits, hit)
			}
		}
		return nil
	case "function_call", "custom_tool_call":
	default:
		return nil
	}

	stamp := parseLogTimestamp(entry.Timestamp)
	if payload.CallID == "" {
		return nil
	}

	var paths []string
	simpleRead := false
	workDir := state.Project
	switch payload.Name {
	case "exec_command", "shell", "shell_command":
		var args map[string]interface{}
		if json.Unmarshal([]byte(payload.Arguments), &args) != nil {
			return nil
		}
		if cwd := stringFromMap(args, "workdir", "cwd"); filepath.IsAbs(cwd) {
			workDir = cwd
		}
		command := stringFromMap(args, "cmd", "command")
		reads, scripts := codexShellSkillReads(command, state.HomeDir)
		paths = append(reads, scripts...)
		simpleRead = codexSilentReads(command, reads, scripts, state.HomeDir)
	case "exec":
		for _, pattern := range codexCommandLiterals {
			for _, match := range pattern.FindAllStringSubmatch(payload.Input, -1) {
				reads, scripts := codexShellSkillReads(codexStringValue(match[1]), state.HomeDir)
				paths = append(paths, reads...)
				paths = append(paths, scripts...)
			}
		}
	case "read_file", "Read":
		var args map[string]interface{}
		if json.Unmarshal([]byte(payload.Arguments), &args) == nil {
			paths = append(paths, stringFromMap(args, "file_path", "path", "target_file"))
		}
	}

	seen := make(map[string]bool)
	var candidates []rawUsageHit
	for _, path := range paths {
		if !isSkillMarkdownPath(path) {
			continue
		}
		path = filepath.Clean(path)
		name := skillNameFromPath(path)
		if !isValidUsageSkillName(name) {
			continue
		}
		if strings.Contains(path, codexDynamicPath) {
			path = ""
		} else if !filepath.IsAbs(path) && filepath.IsAbs(workDir) {
			path = filepath.Join(workDir, path)
		}
		key := path
		if key == "" {
			key = name
		}
		if seen[key] {
			continue
		}
		seen[key] = true

		hit := state.hit(name, path, stamp)
		hit.EventKey = payload.CallID
		candidates = append(candidates, hit)
	}
	if state.codexCalls == nil {
		state.codexCalls = make(map[string]*codexCall)
	}
	state.codexCalls[payload.CallID] = &codexCall{
		started:    at.UnixMilli(),
		candidates: candidates,
		simpleRead: simpleRead,
		wrapped:    payload.Name == "exec",
	}
	return nil
}

func isCodexToolTraffic(line string) bool {
	return strings.Contains(line, `"function_call"`) || strings.Contains(line, `"custom_tool_call"`) ||
		strings.Contains(line, `"function_call_output"`) || strings.Contains(line, `"custom_tool_call_output"`)
}

const codexDynamicPath = "__skillhub_unresolved_path__"

var (
	codexJSLiteral       = `("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\x60(?:[^\x60\\]|\\.)*\x60)`
	codexCommandLiterals = []*regexp.Regexp{
		regexp.MustCompile(`\bcmd\s*:\s*` + codexJSLiteral),
		regexp.MustCompile(`\beval\(load\(["'][^"'\n]*["']\)\)\(\s*` + codexJSLiteral),
	}
	codexInterpolation    = regexp.MustCompile(`\$\{[^}\r\n]+\}`)
	codexPythonRead       = regexp.MustCompile(`\b(?:Path\(["']([^"'\r\n]+)["']\)\s*\.read_(?:text|bytes)\(|open\(["']([^"'\r\n]+)["'](?:,\s*["']r[b]?["'])?\)\s*\.read\()`)
	codexNodeRead         = regexp.MustCompile(`\breadFile(?:Sync)?\(["'\x60]([^"'\x60\r\n]+)["'\x60]`)
	codexSkillHeader      = regexp.MustCompile(`(?m)^---[ \t]*\r?\n(?:[a-zA-Z][^\r\n]*\r?\n){0,8}?name:[ \t]*["']?([a-zA-Z0-9._-]+)["']?[ \t]*\r?$`)
	codexSuccessfulOutput = regexp.MustCompile(`(?m)^Process exited with code 0[ \t]*\r?$`)
	codexFailedOutput     = regexp.MustCompile(`(?m)^Process exited with code [1-9][0-9]*\b`)
	codexDescription      = regexp.MustCompile(`(?m)^description:[ \t]*\S`)
)

func codexStringValue(literal string) string {
	if value, err := strconv.Unquote(literal); err == nil {
		return value
	}
	value := literal[1 : len(literal)-1]
	if literal[0] == '`' {
		return codexInterpolation.ReplaceAllString(value, codexDynamicPath)
	}
	return strings.NewReplacer(`\'`, "'", `\n`, "\n", `\\`, "\\").Replace(value)
}

// Inspect literal commands only. Neither the shell nor the embedded scripts are run.
func codexShellSkillReads(command, homeDir string) (direct, scripts []string) {
	file, err := syntax.NewParser(syntax.Variant(syntax.LangBash)).Parse(strings.NewReader(command), "")
	if err != nil {
		return nil, nil
	}

	config := &expand.Config{
		Env:     expand.ListEnviron("HOME=" + homeDir),
		NoUnset: true,
	}
	syntax.Walk(file, func(node syntax.Node) bool {
		switch node := node.(type) {
		case *syntax.Word, *syntax.FuncDecl:
			return false
		case *syntax.Stmt:
			call, ok := node.Cmd.(*syntax.CallExpr)
			if !ok || len(call.Args) == 0 {
				return true
			}
			switch name := filepath.Base(call.Args[0].Lit()); name {
			case "cat", "head", "tail", "sed", "less", "more", "bat":
				reads := call.Args[1:]
				if name == "sed" {
					reads = codexSedOperands(reads)
				}
				for _, word := range reads {
					source := command[word.Pos().Offset():word.End().Offset()]
					if !strings.Contains(source, "SKILL.md") || strings.Count(source, "{") > 1 {
						continue
					}
					copy := *word
					if syntax.SplitBraces(&copy) && slices.ContainsFunc(copy.Parts, func(part syntax.WordPart) bool {
						brace, ok := part.(*syntax.BraceExp)
						return ok && brace.Sequence
					}) {
						continue
					}
					paths, err := expand.Fields(config, word)
					if err == nil {
						direct = append(direct, paths...)
					}
				}
			case "python", "python3", "node":
				pattern := codexPythonRead
				if name == "node" {
					pattern = codexNodeRead
				}
				for _, redirect := range node.Redirs {
					if redirect.Hdoc != nil {
						code, err := expand.Literal(config, redirect.Hdoc)
						if err == nil {
							scripts = append(scripts, codexScriptReads(pattern, code)...)
						}
					}
				}
				for i, word := range call.Args[1:] {
					if word.Lit() == "-c" || word.Lit() == "-e" {
						if i+2 < len(call.Args) {
							code, err := expand.Literal(config, call.Args[i+2])
							if err == nil {
								scripts = append(scripts, codexScriptReads(pattern, code)...)
							}
						}
						break
					}
				}
			}
			return false
		}
		return true
	})
	return direct, scripts
}

func codexSedOperands(words []*syntax.Word) []*syntax.Word {
	hasScript := false
	for i := 0; i < len(words); i++ {
		switch lit := words[i].Lit(); {
		case lit == "-e" || lit == "-f":
			hasScript = true
			i++
		case lit == "--":
			if !hasScript {
				i++
			}
			return words[min(i+1, len(words)):]
		case !strings.HasPrefix(lit, "-"):
			if !hasScript {
				i++
			}
			return words[i:]
		}
	}
	return nil
}

func codexScriptReads(pattern *regexp.Regexp, script string) []string {
	var paths []string
	for _, match := range pattern.FindAllStringSubmatch(script, -1) {
		for _, path := range match[1:] {
			if path != "" {
				paths = append(paths, path)
			}
		}
	}
	return paths
}

func codexToolOutput(raw json.RawMessage) (output []string, succeeded, failed bool) {
	type outputBlock struct {
		Type string `json:"type"`
		Text string `json:"text"`
	}
	var blocks []outputBlock
	if json.Unmarshal(raw, &blocks) != nil {
		var plain string
		if json.Unmarshal(raw, &plain) != nil {
			return nil, false, false
		}
		blocks = append(blocks, outputBlock{Text: plain})
	}

	for _, block := range blocks {
		if block.Type != "" && block.Type != "input_text" && block.Type != "output_text" {
			continue
		}
		text := block.Text
		var result struct {
			ExitCode *int   `json:"exit_code"`
			Output   string `json:"output"`
		}
		if json.Unmarshal([]byte(text), &result) == nil && result.ExitCode != nil {
			if *result.ExitCode != 0 {
				failed = true
				continue
			}
			succeeded = true
			text = result.Output
		} else if codexFailedOutput.MatchString(text) {
			failed = true
			continue
		} else if codexSuccessfulOutput.MatchString(text) {
			succeeded = true
		}

		output = append(output, strings.ReplaceAll(text, "\r\n", "\n"))
	}
	return output, succeeded, failed
}

func codexOutputSkillNames(output []string) map[string]bool {
	names := make(map[string]bool)
	for _, text := range output {
		for _, match := range codexSkillHeader.FindAllStringSubmatchIndex(text, -1) {
			fields, _, _ := strings.Cut(text[match[1]:], "\n---")
			if codexDescription.MatchString(fields) {
				names[strings.ToLower(text[match[2]:match[3]])] = true
			}
		}
	}
	return names
}

// Partial reads may omit YAML. Require a distinctive multiline excerpt from the named local file.
func codexOutputMatchesSkill(output []string, hit rawUsageHit, homeDir string) bool {
	if len(output) == 0 || !filepath.IsAbs(hit.SkillFilePath) {
		return false
	}
	path, err := filepath.EvalSymlinks(hit.SkillFilePath)
	if err != nil {
		return false
	}
	if !slices.ContainsFunc([]string{homeDir, hit.ProjectPath}, func(dir string) bool {
		if !filepath.IsAbs(dir) {
			return false
		}
		root, err := filepath.EvalSymlinks(dir)
		return err == nil && hasPathPrefix(path, root)
	}) {
		return false
	}

	info, err := os.Stat(path)
	if err != nil || !info.Mode().IsRegular() {
		return false
	}
	file, err := os.Open(path) // #nosec G304 -- resolved local skill under the user's home or session workspace.
	if err != nil {
		return false
	}
	defer func() { _ = file.Close() }()
	data, err := io.ReadAll(io.LimitReader(file, 256*1024))
	if err != nil {
		return false
	}

	lines := strings.Split(strings.ReplaceAll(string(data), "\r\n", "\n"), "\n")
	for i := 0; i+4 <= len(lines); i++ {
		excerpt := strings.TrimSpace(strings.Join(lines[i:i+4], "\n"))
		if len(excerpt) < 100 || strings.Count(excerpt, "\n") < 2 {
			continue
		}
		if slices.ContainsFunc(output, func(text string) bool { return strings.Contains(text, excerpt) }) {
			return true
		}
	}
	return false
}
