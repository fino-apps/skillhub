package service

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
)

const (
	GlobalInstructionsModeManagedBlock = "managed_block"
	GlobalInstructionsModeReplace      = "replace"

	managedBlockStart = "<!-- skillhub:global-instructions:start -->"
	managedBlockEnd   = "<!-- skillhub:global-instructions:end -->"

	instructionPreviewLimit = 256 << 10
)

type GlobalInstructionSpec struct {
	Client      string
	Label       string
	Path        string
	DetectPaths []string
	Note        string
}

type GlobalInstructionTarget struct {
	Client         string
	Label          string
	Path           string
	Detected       bool
	Status         string
	ContentHash    string
	BackupPath     string
	Note           string
	Error          string
	CurrentContent string
}

type GlobalInstructionDiff struct {
	Client         string
	Label          string
	Path           string
	Status         string
	CurrentContent string
	NextContent    string
	BackupPath     string
	Warning        string
}

type GlobalInstructionsState struct {
	Content    string
	UpdatedAt  string
	Revision   string
	SourcePath string
	Targets    []GlobalInstructionTarget
}

type GlobalInstructionsService struct {
	mu         sync.Mutex
	homeDir    string
	sourcePath string
	backupDir  string
	specs      []GlobalInstructionSpec
}

func NewGlobalInstructionsService(homeDir, dataDir string) *GlobalInstructionsService {
	cleanHome := strings.TrimSpace(homeDir)
	sourcePath := filepath.Join(dataDir, "global-instructions.md")
	backupDir := filepath.Join(dataDir, "instruction-backups")
	var specs []GlobalInstructionSpec
	if cleanHome != "" {
		specs = defaultGlobalInstructionSpecs(cleanHome)
	}
	return &GlobalInstructionsService{
		homeDir:    cleanHome,
		sourcePath: sourcePath,
		backupDir:  backupDir,
		specs:      specs,
	}
}

func defaultGlobalInstructionSpecs(home string) []GlobalInstructionSpec {
	codexDir := CodexHomeDir(home)
	claudeDir := ClaudeConfigDir(home)
	opencodeDir := OpenCodeConfigDir(home)
	workbuddyDir := WorkBuddyRootDir(home)
	return []GlobalInstructionSpec{
		{
			Client:      "codex",
			Label:       "Codex",
			Path:        filepath.Join(codexDir, "AGENTS.md"),
			DetectPaths: []string{codexDir},
		},
		{
			Client:      "claude",
			Label:       "Claude Code",
			Path:        filepath.Join(claudeDir, "CLAUDE.md"),
			DetectPaths: []string{claudeDir},
		},
		{
			Client: "gemini",
			Label:  "Gemini CLI / Antigravity",
			Path:   filepath.Join(home, ".gemini", "GEMINI.md"),
			DetectPaths: []string{
				filepath.Join(home, ".gemini"),
				filepath.Join(home, ".gemini", "antigravity"),
			},
			Note: "与 Antigravity 共用此文件，写入一次同时生效。",
		},
		{
			Client:      "opencode",
			Label:       "OpenCode",
			Path:        filepath.Join(opencodeDir, "AGENTS.md"),
			DetectPaths: []string{opencodeDir},
		},
		{
			Client:      "workbuddy",
			Label:       "WorkBuddy",
			Path:        filepath.Join(workbuddyDir, "WORKBUDDY.md"),
			DetectPaths: WorkBuddyRootDirs(home),
		},
		{
			Client:      "copilot",
			Label:       "GitHub Copilot",
			Path:        filepath.Join(home, ".copilot", "copilot-instructions.md"),
			DetectPaths: []string{filepath.Join(home, ".copilot")},
		},
		{
			Client:      "qwen",
			Label:       "Qwen Code",
			Path:        filepath.Join(home, ".qwen", "QWEN.md"),
			DetectPaths: []string{filepath.Join(home, ".qwen")},
		},
		{
			Client: "pi",
			Label:  "Pi",
			Path:   filepath.Join(home, ".pi", "agent", "AGENTS.md"),
			DetectPaths: []string{
				filepath.Join(home, ".pi", "agent"),
				filepath.Join(home, ".pi"),
			},
		},
	}
}

func (s *GlobalInstructionsService) Get() (GlobalInstructionsState, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	return s.stateLocked()
}

func (s *GlobalInstructionsService) Save(content string) (GlobalInstructionsState, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	normalized := normalizeInstructions(content)
	if err := os.MkdirAll(filepath.Dir(s.sourcePath), 0o700); err != nil {
		return GlobalInstructionsState{}, err
	}

	if err := writeInstructionAtomic(s.sourcePath, []byte(normalized), 0o600); err != nil {
		return GlobalInstructionsState{}, err
	}

	return s.stateLocked()
}

func (s *GlobalInstructionsService) Preview(clients []string, mode string) ([]GlobalInstructionDiff, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	resolvedMode, err := normalizeSyncMode(mode)
	if err != nil {
		return nil, err
	}

	content, _, _, err := s.readSourceLocked()
	if err != nil {
		return nil, err
	}

	selected := s.selectSpecsLocked(clients)
	diffs := make([]GlobalInstructionDiff, 0, len(selected))
	for _, spec := range selected {
		diff, _, _ := s.planTargetLocked(spec, content, resolvedMode)
		diffs = append(diffs, diff)
	}
	return diffs, nil
}

func (s *GlobalInstructionsService) Apply(clients []string, mode, expectedRevision string) ([]GlobalInstructionTarget, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	resolvedMode, err := normalizeSyncMode(mode)
	if err != nil {
		return nil, err
	}

	content, _, revision, err := s.readSourceLocked()
	if err != nil {
		return nil, err
	}

	if expectedRevision != "" && expectedRevision != revision {
		return nil, fmt.Errorf("%w: global instructions changed", ErrConflict)
	}

	selected := s.selectSpecsLocked(clients)
	for _, spec := range selected {
		diff, nextData, existed := s.planTargetLocked(spec, content, resolvedMode)
		if diff.Status != "create" && diff.Status != "update" {
			continue
		}

		if err := os.MkdirAll(filepath.Dir(spec.Path), 0o700); err != nil {
			return nil, err
		}

		fileMode := os.FileMode(0o600)
		if existed {
			if info, statErr := os.Stat(spec.Path); statErr == nil {
				fileMode = info.Mode().Perm()
			}
			if diff.BackupPath != "" {
				if err := os.MkdirAll(filepath.Dir(diff.BackupPath), 0o700); err != nil {
					return nil, err
				}
				if err := os.WriteFile(diff.BackupPath, []byte(diff.CurrentContent), 0o600); err != nil {
					return nil, err
				}
			}
		}

		if err := writeInstructionAtomic(spec.Path, nextData, fileMode); err != nil {
			return nil, err
		}
	}

	state, err := s.stateLocked()
	if err != nil {
		return nil, err
	}

	return state.Targets, nil
}

func (s *GlobalInstructionsService) Restore(client, backupPath string) (GlobalInstructionTarget, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	spec, ok := s.findSpecLocked(client)
	if !ok {
		return GlobalInstructionTarget{}, fmt.Errorf("%w: unknown instruction client", ErrInvalid)
	}

	info, err := os.Lstat(spec.Path)
	if err == nil && info.Mode()&os.ModeSymlink != 0 {
		return GlobalInstructionTarget{}, fmt.Errorf("%w: target is a symlink", ErrConflict)
	}
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return GlobalInstructionTarget{}, err
	}

	resolvedBackup, err := s.resolveBackupLocked(spec.Client, backupPath)
	if err != nil {
		return GlobalInstructionTarget{}, err
	}

	data, err := os.ReadFile(resolvedBackup) // #nosec G304 -- resolvedBackup is validated to reside directly inside backupDir for the target client.
	if err != nil {
		return GlobalInstructionTarget{}, err
	}

	if err := os.MkdirAll(filepath.Dir(spec.Path), 0o700); err != nil {
		return GlobalInstructionTarget{}, err
	}

	fileMode := os.FileMode(0o600)
	if info != nil {
		fileMode = info.Mode().Perm()
	}

	if err := writeInstructionAtomic(spec.Path, data, fileMode); err != nil {
		return GlobalInstructionTarget{}, err
	}

	content, _, _, err := s.readSourceLocked()
	if err != nil {
		return GlobalInstructionTarget{}, err
	}

	return s.inspectTargetLocked(spec, content), nil
}

func (s *GlobalInstructionsService) stateLocked() (GlobalInstructionsState, error) {
	content, updatedAt, revision, err := s.readSourceLocked()
	if err != nil {
		return GlobalInstructionsState{}, err
	}

	targets := make([]GlobalInstructionTarget, 0, len(s.specs))
	for _, spec := range s.specs {
		targets = append(targets, s.inspectTargetLocked(spec, content))
	}

	return GlobalInstructionsState{
		Content:    content,
		UpdatedAt:  updatedAt,
		Revision:   revision,
		SourcePath: s.sourcePath,
		Targets:    targets,
	}, nil
}

func (s *GlobalInstructionsService) readSourceLocked() (string, string, string, error) {
	data, err := os.ReadFile(s.sourcePath)
	if errors.Is(err, os.ErrNotExist) {
		return "", "", hashText(""), nil
	}
	if err != nil {
		return "", "", "", err
	}

	content := normalizeInstructions(string(data))
	updatedAt := ""
	if info, statErr := os.Stat(s.sourcePath); statErr == nil {
		updatedAt = info.ModTime().UTC().Format(time.RFC3339)
	}

	return content, updatedAt, hashText(content), nil
}

func (s *GlobalInstructionsService) inspectTargetLocked(spec GlobalInstructionSpec, source string) GlobalInstructionTarget {
	target := GlobalInstructionTarget{
		Client:     spec.Client,
		Label:      spec.Label,
		Path:       spec.Path,
		Detected:   isAnyDirPresent(spec.DetectPaths),
		BackupPath: s.latestBackupLocked(spec.Client),
		Note:       spec.Note,
	}

	info, err := os.Lstat(spec.Path)
	if errors.Is(err, os.ErrNotExist) {
		target.Status = "missing"
		return target
	}
	if err != nil {
		target.Status = "error"
		target.Error = "无法访问文件，请检查路径和权限。"
		return target
	}

	if info.Mode()&os.ModeSymlink != 0 {
		target.Status = "symlink"
		target.Note = "检测到软链接，同步时默认跳过以保留原有管理方式。"
		return target
	}

	data, err := os.ReadFile(spec.Path)
	if err != nil {
		target.Status = "error"
		target.Error = "无法读取文件，请检查权限。"
		return target
	}

	current := normalizeInstructions(string(data))
	target.ContentHash = hashText(current)
	target.Status = classifyTargetStatus(current, source)
	if len(current) > instructionPreviewLimit {
		target.CurrentContent = current[:instructionPreviewLimit]
		if target.Note == "" {
			target.Note = "文件较大，仅展示前 256 KB 预览。"
		} else {
			target.Note += " 文件较大，仅展示前 256 KB 预览。"
		}
	} else {
		target.CurrentContent = current
	}
	return target
}

func (s *GlobalInstructionsService) planTargetLocked(spec GlobalInstructionSpec, source, mode string) (GlobalInstructionDiff, []byte, bool) {
	diff := GlobalInstructionDiff{
		Client: spec.Client,
		Label:  spec.Label,
		Path:   spec.Path,
	}

	info, err := os.Lstat(spec.Path)
	existed := true
	if errors.Is(err, os.ErrNotExist) {
		existed = false
	} else if err != nil {
		diff.Status = "error"
		diff.Warning = "无法访问目标文件，请检查路径和权限。"
		return diff, nil, false
	} else if info.Mode()&os.ModeSymlink != 0 {
		diff.Status = "skip"
		diff.Warning = "检测到软链接，已默认跳过写入以保留原有管理方式。"
		return diff, nil, true
	}

	current := ""
	if existed {
		data, readErr := os.ReadFile(spec.Path)
		if readErr != nil {
			diff.Status = "error"
			diff.Warning = "无法读取目标文件，请检查权限。"
			return diff, nil, true
		}
		current = normalizeInstructions(string(data))
	}

	next, warning, skip := renderInstructionContent(current, source, mode)
	diff.CurrentContent = current
	diff.NextContent = next
	diff.Warning = warning
	if skip {
		diff.Status = "skip"
		return diff, nil, existed
	}

	if existed && current == next {
		diff.Status = "unchanged"
		return diff, nil, true
	}

	if existed {
		diff.Status = "update"
		diff.BackupPath = filepath.Join(s.backupDir, fmt.Sprintf("%s-%s.md", spec.Client, time.Now().UTC().Format("20060102T150405.000000000Z")))
	} else {
		diff.Status = "create"
	}

	return diff, []byte(next), existed
}

func (s *GlobalInstructionsService) selectSpecsLocked(clients []string) []GlobalInstructionSpec {
	if len(clients) == 0 {
		selected := make([]GlobalInstructionSpec, 0, len(s.specs))
		for _, spec := range s.specs {
			if isAnyDirPresent(spec.DetectPaths) {
				selected = append(selected, spec)
			}
		}
		return selected
	}

	selected := make([]GlobalInstructionSpec, 0, len(clients))
	seen := make(map[string]struct{}, len(clients))
	for _, raw := range clients {
		client := strings.TrimSpace(raw)
		if _, exists := seen[client]; exists {
			continue
		}
		spec, ok := s.findSpecLocked(client)
		if !ok {
			continue
		}
		seen[client] = struct{}{}
		selected = append(selected, spec)
	}
	return selected
}

func (s *GlobalInstructionsService) findSpecLocked(client string) (GlobalInstructionSpec, bool) {
	for _, spec := range s.specs {
		if spec.Client == client {
			return spec, true
		}
	}
	return GlobalInstructionSpec{}, false
}

func (s *GlobalInstructionsService) latestBackupLocked(client string) string {
	entries, err := os.ReadDir(s.backupDir)
	if err != nil {
		return ""
	}

	prefix := client + "-"
	matches := make([]string, 0)
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		if strings.HasPrefix(name, prefix) && strings.HasSuffix(name, ".md") {
			matches = append(matches, filepath.Join(s.backupDir, name))
		}
	}
	if len(matches) == 0 {
		return ""
	}

	slices.Sort(matches)
	return matches[len(matches)-1]
}

func (s *GlobalInstructionsService) resolveBackupLocked(client, backupPath string) (string, error) {
	if strings.TrimSpace(backupPath) == "" {
		latest := s.latestBackupLocked(client)
		if latest == "" {
			return "", fmt.Errorf("%w: backup not found", repo.ErrNotFound)
		}
		return latest, nil
	}

	cleanBase := filepath.Clean(s.backupDir)
	cleanTarget := filepath.Clean(backupPath)
	rel, err := filepath.Rel(cleanBase, cleanTarget)
	if err != nil || strings.HasPrefix(rel, "..") || filepath.Dir(rel) != "." {
		return "", fmt.Errorf("%w: invalid backup path", ErrInvalid)
	}

	if !strings.HasPrefix(rel, client+"-") || !strings.HasSuffix(rel, ".md") {
		return "", fmt.Errorf("%w: backup does not match client", ErrInvalid)
	}

	return cleanTarget, nil
}

func normalizeSyncMode(mode string) (string, error) {
	trimmed := strings.TrimSpace(mode)
	if trimmed == "" || trimmed == GlobalInstructionsModeManagedBlock {
		return GlobalInstructionsModeManagedBlock, nil
	}
	if trimmed == GlobalInstructionsModeReplace {
		return GlobalInstructionsModeReplace, nil
	}
	return "", fmt.Errorf("%w: unsupported sync mode", ErrInvalid)
}

func normalizeInstructions(text string) string {
	return strings.ReplaceAll(text, "\r\n", "\n")
}

func classifyTargetStatus(current, source string) string {
	start := strings.Index(current, managedBlockStart)
	end := strings.Index(current, managedBlockEnd)
	if start >= 0 && end > start {
		expectedBlock := formatManagedBlock(source)
		actualBlock := current[start : end+len(managedBlockEnd)]
		if actualBlock == expectedBlock {
			return "synced"
		}
		return "outdated"
	}

	if strings.TrimSpace(source) != "" && strings.TrimSpace(current) == strings.TrimSpace(source) {
		return "synced"
	}

	return "unmanaged"
}

func renderInstructionContent(current, source, mode string) (string, string, bool) {
	if mode == GlobalInstructionsModeReplace {
		return source, "", false
	}

	if strings.Contains(source, managedBlockStart) || strings.Contains(source, managedBlockEnd) {
		return current, "主文本包含保留的 skillhub 托管块标记，请移除后再同步。", true
	}

	block := formatManagedBlock(source)
	start := strings.Index(current, managedBlockStart)
	end := strings.Index(current, managedBlockEnd)
	if (start >= 0 && end < 0) || (start < 0 && end >= 0) || (start >= 0 && end >= 0 && end < start) {
		return current, "检测到不完整的 skillhub 托管块标记，已跳过写入以免覆盖现有内容。", true
	}

	if start >= 0 && end > start {
		if strings.TrimSpace(source) == "" {
			before := strings.TrimRight(current[:start], "\n")
			after := strings.TrimLeft(current[end+len(managedBlockEnd):], "\n")
			if before == "" {
				return after, "", false
			}
			if after == "" {
				return before + "\n", "", false
			}
			return before + "\n\n" + after, "", false
		}
		return current[:start] + block + current[end+len(managedBlockEnd):], "", false
	}

	if strings.TrimSpace(source) == "" {
		return current, "主文本为空，未写入新的托管块。", true
	}

	if strings.TrimSpace(current) == "" {
		return block + "\n", "", false
	}

	trimmed := strings.TrimRight(current, "\n")
	return trimmed + "\n\n" + block + "\n", "", false
}

func formatManagedBlock(source string) string {
	body := strings.TrimSpace(source)
	if body == "" {
		return managedBlockStart + "\n" + managedBlockEnd
	}
	return managedBlockStart + "\n" + body + "\n" + managedBlockEnd
}

func isAnyDirPresent(paths []string) bool {
	for _, p := range paths {
		if info, err := os.Stat(p); err == nil && info.IsDir() {
			return true
		}
	}
	return false
}

func hashText(text string) string {
	sum := sha256.Sum256([]byte(text))
	return hex.EncodeToString(sum[:])
}

func writeInstructionAtomic(path string, data []byte, mode os.FileMode) error {
	dir := filepath.Dir(path)
	tmp, err := os.CreateTemp(dir, ".skillhub-instructions-*")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpPath)
		}
	}()

	if err := tmp.Chmod(mode); err != nil {
		_ = tmp.Close()
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}

	if err := os.Rename(tmpPath, path); err != nil {
		return err
	}
	cleanup = false
	return nil
}
