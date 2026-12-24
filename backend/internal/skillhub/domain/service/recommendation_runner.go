package service

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	RecommendationTaskRunning   = "running"
	RecommendationTaskSucceeded = "succeeded"
	RecommendationTaskFailed    = "failed"
	RecommendationTaskCancelled = "cancelled"

	defaultRecommendationTimeout = 5 * time.Minute
	maxCapturedCommandOutput     = 16 * 1024
)

type RecommendationAgent struct {
	ID         string
	Label      string
	BinaryPath string
}

type RecommendationTask struct {
	ProjectPath      string
	Agent            string
	Status           string
	RecommendationID string
	Error            string
	StartedAt        time.Time
	FinishedAt       time.Time
}

type RecommendationEndpoint struct {
	URL   string
	Token string
}

type RecommendationRunnerDeps struct {
	EndpointProvider func() (RecommendationEndpoint, error)
	Lookup           func(ctx context.Context, projectPath string) (ProjectRecommendationRecord, error)
	LookPath         func(name string) (string, error)
	Exec             func(ctx context.Context, dir, name string, args, extraEnv []string, stdin string) (string, error)
	EnvProvider      func(base []string) []string
	Timeout          time.Duration
}

type agentSpec struct {
	id    string
	label string
}

var supportedAgents = []agentSpec{
	{
		id:    "claude",
		label: "Claude Code",
	},
	{
		id:    "codex",
		label: "Codex",
	},
	{
		id:    "gemini",
		label: "Gemini CLI",
	},
}

type runningRecommendation struct {
	task   RecommendationTask
	cancel context.CancelFunc
}

type RecommendationRunner struct {
	endpointProvider func() (RecommendationEndpoint, error)
	lookup           func(ctx context.Context, projectPath string) (ProjectRecommendationRecord, error)
	lookPath         func(name string) (string, error)
	execCmd          func(ctx context.Context, dir, name string, args, extraEnv []string, stdin string) (string, error)
	timeout          time.Duration

	baseCtx    context.Context
	baseCancel context.CancelFunc
	wg         sync.WaitGroup

	mu     sync.Mutex
	closed bool
	tasks  map[string]*runningRecommendation
}

func NewRecommendationRunner(deps RecommendationRunnerDeps) *RecommendationRunner {
	lookPath := deps.LookPath
	if lookPath == nil {
		lookPath = resolveAgentBinary
	}

	execCmd := deps.Exec
	if execCmd == nil {
		envProvider := deps.EnvProvider
		execCmd = func(ctx context.Context, dir, name string, args, extraEnv []string, stdin string) (string, error) {
			baseEnv := os.Environ()
			if envProvider != nil {
				baseEnv = envProvider(baseEnv)
			}
			return runAgentCommandWithEnv(ctx, dir, name, args, baseEnv, extraEnv, stdin)
		}
	}

	timeout := deps.Timeout
	if timeout <= 0 {
		timeout = defaultRecommendationTimeout
	}

	baseCtx, baseCancel := context.WithCancel(context.Background())

	return &RecommendationRunner{
		endpointProvider: deps.EndpointProvider,
		lookup:           deps.Lookup,
		lookPath:         lookPath,
		execCmd:          execCmd,
		timeout:          timeout,
		baseCtx:          baseCtx,
		baseCancel:       baseCancel,
		tasks:            make(map[string]*runningRecommendation),
	}
}

const RecommendationPromptProjectPlaceholder = "{{PROJECT_PATH}}"

func RecommendationPromptTemplate() string {
	return strings.Join([]string{
		"请分析当前项目的技术栈、目录结构与工程规范，并通过 skillhub MCP 为该项目整理现有技能并生成技能推荐方案：",
		"目标项目路径：" + RecommendationPromptProjectPlaceholder,
		"1. 先调用 get_project_recommendations 检查是否已有推荐记录；若已存在，直接根据返回的 skillName 对照现有技能，保持仍然适用的推荐稳定，移除现已安装的技能，避开 dismissed: true 的项，仅针对新增需求或技术栈变化做增量补充。",
		"2. 盘点项目现有技能目录（如 .agents/skills、.claude/skills、.codex/skills、.github/skills）与 SKILL.md，用单次只读探测命令同时核对真实物理路径（软链接指向）并仅提取各 SKILL.md 的 YAML frontmatter（--- 之间的 name/description，通常前 10–12 行），避免逐个 read_file 50 行；仅对描述模糊的技能按需补读正文。共享同一物理目录仅按主目录保留一份评估并注明共享关系，切勿将软链接副本标为 remove；仅对物理路径不同且内容重复的冗余项标为 remove。结合技术栈在 existingSkills 中逐一给出评估：name、directory（相对项目根目录）、verdict（keep / remove / replace）与 reason（replace 时尽量填写 replacementSkillId 与 replacementName）。",
		"3. 结合项目技术栈调用 search_skills，优先将核心技术词按 4–8 个分批传入 keywords 数组或结合 categories/tags 过滤（支持大小写不敏感匹配，go、ui、ai 等超短词优先用 tags 过滤以减少误匹配）；仅在首次全面建档且定向检索不足时再用 pageSize: 100 分页浏览，增量更新场景避免全量翻页，跳过已安装技能，挑选最适合本项目的已有技能（按 high/medium/low 标注优先级并说明理由）。",
		"4. 仅针对本地库明确缺失的关键技术栈能力，调用 search_discovery_skills 在 skills.sh 中发起 2–3 次精准检索作为补充建议（不要编造外部链接，避免对已覆盖领域发散搜索）。",
		"5. 专属定制建议（可选，宁缺毋滥）：结合项目现有技能目录及 AGENTS.md/CLAUDE.md，仅当项目存在现有技能与通用技能均未覆盖、且值得沉淀为独立按场景触发 Skill（而非简单写在 AGENTS.md）的专属规范或流程时，才提出 1-3 个定制技能蓝图（名称、用途、核心规则要点）；若无需定制，请将 customProposals 留空（[]），不要勉强凑数，也不要重复推荐项目已有的技能。",
		"6. 调用 submit_project_recommendations 提交上述评估与推荐方案（localSkills 建议同时附带 skillName 作为兜底）。请勿修改任何项目文件，也不要在摘要或理由中写入任何密钥、凭据或敏感源码。",
	}, "\n")
}

func BuildRecommendationPrompt(projectPath string) string {
	target := strings.TrimSpace(projectPath)
	if target == "" {
		target = "当前工作区根目录（请填写绝对路径）"
	}
	return strings.ReplaceAll(RecommendationPromptTemplate(), RecommendationPromptProjectPlaceholder, target)
}

func (r *RecommendationRunner) AvailableAgents() []RecommendationAgent {
	agents := make([]RecommendationAgent, 0, len(supportedAgents))
	for _, spec := range supportedAgents {
		binary, err := r.lookPath(spec.id)
		if err != nil || strings.TrimSpace(binary) == "" {
			continue
		}
		agents = append(agents, RecommendationAgent{
			ID:         spec.id,
			Label:      spec.label,
			BinaryPath: binary,
		})
	}
	return agents
}

func (r *RecommendationRunner) Tasks() []RecommendationTask {
	r.mu.Lock()
	defer r.mu.Unlock()

	list := make([]RecommendationTask, 0, len(r.tasks))
	for _, entry := range r.tasks {
		list = append(list, entry.task)
	}
	sort.Slice(list, func(i, j int) bool {
		return list[i].StartedAt.After(list[j].StartedAt)
	})
	return list
}

func (r *RecommendationRunner) Start(projectPath, requestedAgent string) (RecommendationTask, error) {
	normalized, err := NormalizeProjectPath(projectPath)
	if err != nil {
		return RecommendationTask{}, err
	}

	info, err := os.Stat(normalized)
	if err != nil || !info.IsDir() {
		return RecommendationTask{}, fmt.Errorf("%w: project directory does not exist", ErrInvalid)
	}

	agent, err := r.selectAgent(requestedAgent)
	if err != nil {
		return RecommendationTask{}, err
	}

	if r.endpointProvider == nil {
		return RecommendationTask{}, fmt.Errorf("%w: skillhub MCP is unavailable", ErrInvalid)
	}

	endpoint, err := r.endpointProvider()
	if err != nil {
		return RecommendationTask{}, fmt.Errorf("%w: %v", ErrInvalid, err)
	}

	r.mu.Lock()
	if r.closed {
		r.mu.Unlock()
		return RecommendationTask{}, fmt.Errorf("%w: recommendation runner is closed", ErrInvalid)
	}
	if existing, ok := r.tasks[normalized]; ok && existing.task.Status == RecommendationTaskRunning {
		task := existing.task
		r.mu.Unlock()
		return task, nil
	}

	taskCtx, cancel := context.WithTimeout(r.baseCtx, r.timeout)
	now := time.Now().UTC()
	entry := &runningRecommendation{
		task: RecommendationTask{
			ProjectPath: normalized,
			Agent:       agent.ID,
			Status:      RecommendationTaskRunning,
			StartedAt:   now,
		},
		cancel: cancel,
	}
	r.tasks[normalized] = entry
	snapshot := entry.task
	r.wg.Add(1)
	r.mu.Unlock()

	go r.execute(taskCtx, entry, agent, endpoint)

	return snapshot, nil
}

func (r *RecommendationRunner) Cancel(projectPath string) error {
	normalized, err := NormalizeProjectPath(projectPath)
	if err != nil {
		return err
	}

	r.mu.Lock()
	entry, ok := r.tasks[normalized]
	if !ok || entry.task.Status != RecommendationTaskRunning {
		r.mu.Unlock()
		return nil
	}
	cancel := entry.cancel
	r.mu.Unlock()

	if cancel != nil {
		cancel()
	}
	return nil
}

func (r *RecommendationRunner) Close() {
	r.mu.Lock()
	r.closed = true
	r.mu.Unlock()

	r.baseCancel()
	r.wg.Wait()
}

func (r *RecommendationRunner) selectAgent(requested string) (RecommendationAgent, error) {
	agents := r.AvailableAgents()
	if len(agents) == 0 {
		return RecommendationAgent{}, fmt.Errorf("%w: 未检测到可用的本机 AI CLI（claude / codex / gemini）", ErrInvalid)
	}

	target := strings.ToLower(strings.TrimSpace(requested))
	if target == "" {
		return agents[0], nil
	}

	for _, agent := range agents {
		if agent.ID == target {
			return agent, nil
		}
	}
	return RecommendationAgent{}, fmt.Errorf("%w: 未检测到本机 %s CLI", ErrInvalid, target)
}

func (r *RecommendationRunner) execute(
	ctx context.Context,
	entry *runningRecommendation,
	agent RecommendationAgent,
	endpoint RecommendationEndpoint,
) {
	defer r.wg.Done()
	defer entry.cancel()

	var previousUpdated time.Time
	if r.lookup != nil {
		if existing, err := r.lookup(context.Background(), entry.task.ProjectPath); err == nil {
			previousUpdated = existing.UpdateTime
		}
	}

	prompt := BuildRecommendationPrompt(entry.task.ProjectPath)
	args, extraEnv, stdin, cleanup, err := buildAgentInvocation(agent.ID, entry.task.ProjectPath, endpoint, prompt)
	if cleanup != nil {
		defer cleanup()
	}
	if err != nil {
		r.finish(entry, RecommendationTaskFailed, "", err.Error())
		return
	}

	output, runErr := r.execCmd(ctx, entry.task.ProjectPath, agent.BinaryPath, args, extraEnv, stdin)
	if errors.Is(ctx.Err(), context.Canceled) {
		r.finish(entry, RecommendationTaskCancelled, "", "已取消分析")
		return
	}
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		r.finish(entry, RecommendationTaskFailed, "", "分析超时，请稍后重试或改用手动指令")
		return
	}

	var recID string
	var updated bool
	if r.lookup != nil {
		if record, lookupErr := r.lookup(context.Background(), entry.task.ProjectPath); lookupErr == nil {
			if previousUpdated.IsZero() || record.UpdateTime.After(previousUpdated) {
				recID = record.ID
				updated = true
			}
		}
	}

	if updated {
		r.finish(entry, RecommendationTaskSucceeded, recID, "")
		return
	}

	if runErr != nil {
		r.finish(entry, RecommendationTaskFailed, "", summarizeCommandError(runErr, output))
		return
	}

	r.finish(entry, RecommendationTaskFailed, "", "Agent 已结束但未提交推荐方案，请检查 MCP 连接或 CLI 登录状态")
}

func (r *RecommendationRunner) finish(entry *runningRecommendation, status, recommendationID, errMsg string) {
	r.mu.Lock()
	defer r.mu.Unlock()

	if current, ok := r.tasks[entry.task.ProjectPath]; !ok || current != entry {
		return
	}
	entry.task.Status = status
	entry.task.RecommendationID = recommendationID
	entry.task.Error = errMsg
	entry.task.FinishedAt = time.Now().UTC()
}

func buildAgentInvocation(agentID, projectPath string, endpoint RecommendationEndpoint, prompt string) ([]string, []string, string, func(), error) {
	switch agentID {
	case "claude":
		tmpDir, err := os.MkdirTemp("", "skillhub-mcp-*")
		if err != nil {
			return nil, nil, "", nil, err
		}
		cleanup := func() {
			_ = os.RemoveAll(tmpDir)
		}

		cfg := map[string]any{
			"mcpServers": map[string]any{
				"skillhub": map[string]any{
					"type": "http",
					"url":  endpoint.URL,
					"headers": map[string]string{
						"Authorization": "Bearer " + endpoint.Token,
					},
				},
			},
		}
		data, err := json.Marshal(cfg)
		if err != nil {
			cleanup()
			return nil, nil, "", nil, err
		}

		cfgPath := filepath.Join(tmpDir, "mcp.json")
		if err := os.WriteFile(cfgPath, data, 0600); err != nil {
			cleanup()
			return nil, nil, "", nil, err
		}

		allowedTools := strings.Join([]string{
			"Read",
			"Glob",
			"Grep",
			"mcp__skillhub__get_project_recommendations",
			"mcp__skillhub__list_skill_facets",
			"mcp__skillhub__search_skills",
			"mcp__skillhub__get_skill",
			"mcp__skillhub__search_discovery_skills",
			"mcp__skillhub__submit_project_recommendations",
		}, ",")

		return []string{
			"-p",
			"--no-session-persistence",
			"--permission-mode", "dontAsk",
			"--strict-mcp-config",
			"--mcp-config", cfgPath,
			"--allowed-tools", allowedTools,
		}, nil, prompt, cleanup, nil

	case "codex":
		const tokenEnvName = "SKILLHUB_MCP_TOKEN" // #nosec G101 -- Environment variable name, not a credential.
		return []string{
				"exec",
				"--sandbox", "read-only",
				"--skip-git-repo-check",
				"--ephemeral",
				"-C", projectPath,
				"-c", "mcp_servers.skillhub.url=" + strconv.Quote(endpoint.URL),
				"-c", "mcp_servers.skillhub.bearer_token_env_var=" + strconv.Quote(tokenEnvName),
				"-",
			}, []string{
				tokenEnvName + "=" + endpoint.Token,
			}, prompt, nil, nil

	case "gemini":
		return []string{
				"-p", prompt,
				"--approval-mode", "yolo",
				"--allowed-mcp-server-names", "skillhub",
			}, []string{
				"GEMINI_CLI_TRUST_WORKSPACE=true",
			}, "", nil, nil

	default:
		return nil, nil, "", nil, fmt.Errorf("%w: unsupported agent %q", ErrInvalid, agentID)
	}
}

func runAgentCommand(ctx context.Context, dir, name string, args, extraEnv []string, stdin string) (string, error) {
	return runAgentCommandWithEnv(ctx, dir, name, args, os.Environ(), extraEnv, stdin)
}

func runAgentCommandWithEnv(ctx context.Context, dir, name string, args, baseEnv, extraEnv []string, stdin string) (string, error) {
	cmd := exec.CommandContext(ctx, name, args...) // #nosec G204 -- name is resolved from the fixed allowlist of local CLI binaries.
	cmd.Dir = dir
	cmd.Env = buildChildEnv(baseEnv, filepath.Dir(name), extraEnv)
	if stdin != "" {
		cmd.Stdin = strings.NewReader(stdin)
	}

	var buf limitedBuffer
	cmd.Stdout = &buf
	cmd.Stderr = &buf

	err := cmd.Run()
	return buf.String(), err
}

func buildChildEnv(baseEnv []string, binaryDir string, extraEnv []string) []string {
	prependDirs := []string{
		binaryDir,
		"/opt/homebrew/bin",
		"/usr/local/bin",
	}

	var existingPath string
	filtered := make([]string, 0, len(baseEnv)+len(extraEnv)+1)
	for _, entry := range baseEnv {
		if strings.HasPrefix(entry, "PATH=") {
			existingPath = strings.TrimPrefix(entry, "PATH=")
			continue
		}
		filtered = append(filtered, entry)
	}

	seen := make(map[string]struct{}, len(prependDirs)+8)
	parts := make([]string, 0, len(prependDirs)+8)
	addDir := func(dir string) {
		trimmed := strings.TrimSpace(dir)
		if trimmed == "" || trimmed == "." {
			return
		}
		if _, ok := seen[trimmed]; ok {
			return
		}
		seen[trimmed] = struct{}{}
		parts = append(parts, trimmed)
	}

	for _, dir := range prependDirs {
		addDir(dir)
	}
	for _, dir := range filepath.SplitList(existingPath) {
		addDir(dir)
	}

	filtered = append(filtered, "PATH="+strings.Join(parts, string(os.PathListSeparator)))
	filtered = append(filtered, extraEnv...)
	return filtered
}

type limitedBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *limitedBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()

	total := len(p)
	if total >= maxCapturedCommandOutput {
		b.buf.Reset()
		_, _ = b.buf.Write(p[total-maxCapturedCommandOutput:])
		return total, nil
	}
	if b.buf.Len()+total > maxCapturedCommandOutput {
		overflow := b.buf.Len() + total - maxCapturedCommandOutput
		b.buf.Next(overflow)
	}
	_, _ = b.buf.Write(p)
	return total, nil
}

func (b *limitedBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()

	return strings.TrimSpace(b.buf.String())
}

var ansiEscapePattern = regexp.MustCompile(`\x1b\[[0-9;]*[a-zA-Z]`)

func summarizeCommandError(err error, output string) string {
	cleaned := ansiEscapePattern.ReplaceAllString(output, "")
	lines := strings.Split(strings.TrimSpace(cleaned), "\n")
	for i := len(lines) - 1; i >= 0; i-- {
		line := strings.TrimSpace(lines[i])
		if line != "" {
			if len([]rune(line)) > 240 {
				return string([]rune(line)[:240]) + "…"
			}
			return line
		}
	}
	return err.Error()
}

func resolveAgentBinary(name string) (string, error) {
	if found, err := exec.LookPath(name); err == nil {
		return found, nil
	}

	candidates := []string{
		"/opt/homebrew/bin/" + name,
		"/usr/local/bin/" + name,
	}
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		candidates = append(candidates,
			filepath.Join(home, ".local", "bin", name),
			filepath.Join(home, ".npm-global", "bin", name),
			filepath.Join(home, ".volta", "bin", name),
			filepath.Join(home, ".bun", "bin", name),
		)
		if nvmBins, globErr := filepath.Glob(filepath.Join(home, ".nvm", "versions", "node", "*", "bin", name)); globErr == nil {
			sort.Sort(sort.Reverse(sort.StringSlice(nvmBins)))
			candidates = append(candidates, nvmBins...)
		}
	}

	for _, candidate := range candidates {
		info, err := os.Stat(candidate)
		if err == nil && !info.IsDir() && info.Mode()&0111 != 0 {
			return candidate, nil
		}
	}
	return "", exec.ErrNotFound
}
