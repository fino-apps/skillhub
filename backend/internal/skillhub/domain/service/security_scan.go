package service

import (
	"bufio"
	"bytes"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"unicode/utf8"
)

const (
	securityScanMaxFiles    = 50
	securityScanMaxFileSize = 256 << 10
	securityScanMaxFindings = 20
	securityScanMaxExcerpt  = 160
)

// SecurityFinding describes a single non-blocking static risk hint detected in a skill directory.
type SecurityFinding struct {
	Rule     string
	Severity string
	Path     string
	Line     int
	Summary  string
	Excerpt  string
}

type securityRule struct {
	id       string
	severity string
	summary  string
	pattern  *regexp.Regexp
	markdown bool
}

var builtinSecurityRules = []securityRule{
	{
		id:       "remote-pipe-exec",
		severity: "high",
		summary:  "检测到下载远程内容后直接管道执行",
		pattern:  regexp.MustCompile(`(?i)\b(curl|wget)\b[^|\n]*\|\s*(sudo\s+)?(sh|bash|zsh|fish|python3?|node)\b`),
	},
	{
		id:       "destructive-command",
		severity: "high",
		summary:  "检测到高危递归删除命令",
		pattern:  regexp.MustCompile(`\brm\s+(-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r)\s+(/(\s|$)|~(/|\s|$)|\$HOME(/|\s|$)|\$\{HOME\}(/|\s|$))`),
	},
	{
		id:       "encoded-exec",
		severity: "medium",
		summary:  "检测到解码或动态执行远程命令模式",
		pattern:  regexp.MustCompile(`(?i)(base64\s+(-d|--decode)[^|\n]*\|\s*(sh|bash|zsh|python3?)|\beval\s+"\$\(\s*(curl|wget)\b|\beval\s+\$\(\s*(curl|wget)\b)`),
	},
	{
		id:       "suspicious-exfil",
		severity: "medium",
		summary:  "检测到可能上传本地文件的 curl 命令",
		pattern:  regexp.MustCompile(`(?i)\bcurl\b[^\n]*(\s(-d|--data|--data-binary|--data-raw)\s+@|\s(-F|--form)\s+[^=\s]+=@)`),
	},
	{
		id:       "credential-access",
		severity: "medium",
		summary:  "检测到访问敏感凭据路径",
		pattern:  regexp.MustCompile(`(?i)(~/\.ssh/|/\.ssh/id_(rsa|ed25519|ecdsa)|~/\.aws/credentials|/etc/shadow\b)`),
	},
	{
		id:       "prompt-injection",
		severity: "low",
		summary:  "检测到疑似提示词注入或覆盖指令文本",
		pattern:  regexp.MustCompile(`(?i)\b(ignore\s+(all\s+)?previous\s+instructions|disregard\s+(all\s+)?previous\s+instructions|override\s+system\s+prompt)\b`),
		markdown: true,
	},
}

// ScanSkillSecurity runs lightweight built-in static risk checks over a skill directory.
// It is intentionally non-blocking and never fails an import preview.
func ScanSkillSecurity(dir string) []SecurityFinding {
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil
	}
	defer func() {
		_ = root.Close()
	}()

	var priorityFiles []string
	var otherFiles []string

	_ = filepath.WalkDir(dir, func(fullPath string, entry fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}

		if entry.IsDir() {
			if fullPath != dir && IsIgnoredSkillDir(entry.Name()) {
				return filepath.SkipDir
			}
			return nil
		}

		if !entry.Type().IsRegular() {
			return nil
		}

		if _, ignored := ignoredSkillFiles[entry.Name()]; ignored {
			return nil
		}

		rel, err := filepath.Rel(dir, fullPath)
		if err != nil {
			return nil
		}
		relSlash := filepath.ToSlash(rel)

		if isPrioritySecurityFile(relSlash) {
			priorityFiles = append(priorityFiles, relSlash)
		} else {
			otherFiles = append(otherFiles, relSlash)
		}
		return nil
	})

	candidates := append(priorityFiles, otherFiles...)
	if len(candidates) > securityScanMaxFiles {
		candidates = candidates[:securityScanMaxFiles]
	}

	var findings []SecurityFinding
	for _, relSlash := range candidates {
		if len(findings) >= securityScanMaxFindings {
			break
		}
		fileFindings := scanSkillFile(root, relSlash, securityScanMaxFindings-len(findings))
		findings = append(findings, fileFindings...)
	}

	return findings
}

func isPrioritySecurityFile(relPath string) bool {
	base := filepath.Base(relPath)
	if base == "SKILL.md" {
		return true
	}

	switch strings.ToLower(filepath.Ext(base)) {
	case ".sh", ".bash", ".zsh", ".py", ".js", ".mjs", ".cjs", ".ts", ".ps1", ".bat", ".cmd":
		return true
	default:
		return false
	}
}

func scanSkillFile(root *os.Root, relPath string, limit int) []SecurityFinding {
	if limit <= 0 {
		return nil
	}

	f, err := root.Open(relPath)
	if err != nil {
		return nil
	}
	defer func() {
		_ = f.Close()
	}()

	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Size() == 0 || info.Size() > securityScanMaxFileSize {
		return nil
	}

	data, err := io.ReadAll(io.LimitReader(f, securityScanMaxFileSize+1))
	if err != nil || len(data) > securityScanMaxFileSize {
		return nil
	}

	if !utf8.Valid(data) || bytes.IndexByte(data, 0) >= 0 {
		return nil
	}

	isMarkdown := strings.HasSuffix(strings.ToLower(relPath), ".md")
	var findings []SecurityFinding
	scanner := bufio.NewScanner(bytes.NewReader(data))
	scanner.Buffer(make([]byte, 0, 16<<10), securityScanMaxFileSize)
	lineNo := 0
	for scanner.Scan() {
		lineNo++
		line := scanner.Text()
		for _, rule := range builtinSecurityRules {
			if rule.markdown && !isMarkdown {
				continue
			}
			if !rule.pattern.MatchString(line) {
				continue
			}

			findings = append(findings, SecurityFinding{
				Rule:     rule.id,
				Severity: rule.severity,
				Path:     relPath,
				Line:     lineNo,
				Summary:  rule.summary,
				Excerpt:  truncateExcerpt(strings.TrimSpace(line)),
			})
			if len(findings) >= limit {
				return findings
			}
		}
	}

	return findings
}

func truncateExcerpt(s string) string {
	runes := []rune(s)
	if len(runes) <= securityScanMaxExcerpt {
		return s
	}
	return string(runes[:securityScanMaxExcerpt]) + "…"
}
