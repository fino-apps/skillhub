package service

import (
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"os"
	"os/exec"
	"sort"
	"strings"
	"sync"
	"unicode/utf8"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/fino-io/core/go/fino/core"
	"github.com/google/uuid"
)

type McpVariable struct {
	Name  string
	Value *string
}

type McpInput struct {
	Name        string
	Transport   string
	Command     string
	URL         string
	Description string
	Args        []string
	Env         []McpVariable
	Headers     []McpVariable
}

type McpView struct {
	ID          string
	Name        string
	Transport   string
	Command     string
	URL         string
	Description string
	Args        []string
	EnvNames    []string
	HeaderNames []string
}

type McpConnection struct {
	Transport string
	Command   string
	URL       string
	Args      []string
	Env       map[string]string
	Headers   map[string]string
}

type McpTool struct {
	Name        string
	Description string
}

var ErrMcpAuthentication = errors.New("MCP authentication failed")

type McpImportPreview struct {
	Token       string
	Client      string
	Name        string
	Transport   string
	Command     string
	URL         string
	ArgCount    int
	EnvNames    []string
	HeaderNames []string
	Unsupported []string
}

type McpScanResult struct {
	Client     string
	Path       string
	Status     string
	Candidates []McpImportPreview
}

type McpScanner interface {
	Scan() ([]McpScanResult, error)
	Resolve(string) (McpInput, error)
}

type McpTester interface {
	Test(context.Context, McpConnection) ([]McpTool, error)
}

type McpSyncPreview struct {
	Client          string
	Path            string
	Status          string
	BackupDirectory string
	ChangedFields   []string
}

type McpSyncResult struct {
	Client      string
	Status      string
	OperationID string
}

type McpSyncHistory struct {
	Client           string
	Path             string
	Status           string
	OperationID      string
	CreateTime       string
	BackupAvailable  bool
	RestoreAvailable bool
}

type McpSynchronizer interface {
	Preview(context.Context, string, McpInput, []string, []string) (string, []McpSyncPreview, error)
	PreviewRemoval(context.Context, string, McpInput, []string) (string, []McpSyncPreview, error)
	Apply(context.Context, string, string, McpInput) ([]McpSyncResult, error)
	Restore(context.Context, string, string, string) (string, error)
	History(context.Context, string, string) ([]McpSyncHistory, string, error)
	KeepConflict(context.Context, string, string, string) error
	DeleteBackup(context.Context, string, string, string) error
}

func (s *McpManager) DeleteSyncBackup(ctx context.Context, serverID, client, operationID string) error {
	s.writes.Lock()
	defer s.writes.Unlock()

	if s.syncer == nil {
		return ErrInvalid
	}

	if _, err := s.syncInput(ctx, serverID); err != nil {
		return err
	}

	return s.syncer.DeleteBackup(ctx, serverID, client, operationID)
}

func (s *McpManager) KeepSyncConflict(ctx context.Context, serverID, client, operationID string) error {
	s.writes.Lock()
	defer s.writes.Unlock()

	if s.syncer == nil {
		return ErrInvalid
	}

	if _, err := s.syncInput(ctx, serverID); err != nil {
		return err
	}

	return s.syncer.KeepConflict(ctx, serverID, client, operationID)
}

func (s *McpManager) SyncHistory(ctx context.Context, id, before string) ([]McpSyncHistory, string, error) {
	s.writes.Lock()
	defer s.writes.Unlock()

	if s.syncer == nil {
		return nil, "", ErrInvalid
	}

	if _, err := s.syncInput(ctx, id); err != nil {
		return nil, "", err
	}

	if before != "" {
		if _, err := uuid.Parse(before); err != nil {
			return nil, "", ErrInvalid
		}
	}

	return s.syncer.History(ctx, id, before)
}

func (s *McpManager) RestoreSync(ctx context.Context, serverID, client, operationID string) (string, error) {
	s.writes.Lock()
	defer s.writes.Unlock()

	if s.syncer == nil {
		return "", ErrInvalid
	}

	if _, err := s.syncInput(ctx, serverID); err != nil {
		return "", err
	}

	return s.syncer.Restore(ctx, serverID, client, operationID)
}

type McpManager struct {
	repo    repo.IMcpServerRepo
	tester  McpTester
	scanner McpScanner
	syncer  McpSynchronizer
	writes  sync.Mutex
}

// SetSynchronizer is called during server construction, before requests begin.
func (s *McpManager) SetSynchronizer(syncer McpSynchronizer) {
	s.syncer = syncer
}

func (s *McpManager) SyncAvailable() bool {
	return s != nil && s.syncer != nil
}

func (s *McpManager) syncInput(ctx context.Context, id string) (McpInput, error) {
	if _, err := uuid.Parse(id); err != nil {
		return McpInput{}, ErrInvalid
	}

	row, err := s.repo.GetMcpServer(ctx, model.McpServerID(id))
	if err != nil {
		return McpInput{}, err
	}

	input := McpInput{
		Name:      row.Name(),
		Transport: row.Transport(),
		Command:   row.Command(),
		URL:       row.Url(),
	}
	var env, headers map[string]string
	if json.Unmarshal([]byte(row.ArgsJson()), &input.Args) != nil ||
		json.Unmarshal([]byte(row.EnvJson()), &env) != nil ||
		json.Unmarshal([]byte(row.HeadersJson()), &headers) != nil {
		return McpInput{}, ErrInvalid
	}

	for key, value := range env {
		value := value
		input.Env = append(input.Env, McpVariable{
			Name:  key,
			Value: &value,
		})
	}
	for key, value := range headers {
		value := value
		input.Headers = append(input.Headers, McpVariable{
			Name:  key,
			Value: &value,
		})
	}

	return input, nil
}

func (s *McpManager) PreviewSync(ctx context.Context, id string, clients, takeover []string, remove bool) (string, []McpSyncPreview, error) {
	s.writes.Lock()
	defer s.writes.Unlock()

	if s.syncer == nil {
		return "", nil, ErrInvalid
	}

	input, err := s.syncInput(ctx, id)
	if err != nil {
		return "", nil, err
	}

	if remove {
		return s.syncer.PreviewRemoval(ctx, id, input, clients)
	}
	return s.syncer.Preview(ctx, id, input, clients, takeover)
}

func (s *McpManager) ApplySync(ctx context.Context, id, token string) ([]McpSyncResult, error) {
	s.writes.Lock()
	defer s.writes.Unlock()

	if s.syncer == nil || len(token) != 64 {
		return nil, ErrInvalid
	}

	input, err := s.syncInput(ctx, id)
	if err != nil {
		return nil, err
	}

	return s.syncer.Apply(ctx, token, id, input)
}

func NewMcpManager(store repo.IMcpServerRepo, tester McpTester, scanner McpScanner) *McpManager {
	return &McpManager{
		repo:    store,
		tester:  tester,
		scanner: scanner,
	}
}

func (s *McpManager) Scan() ([]McpScanResult, error) {
	if s.scanner == nil {
		return nil, ErrInvalid
	}
	return s.scanner.Scan()
}

func (s *McpManager) Import(ctx context.Context, token string) (McpView, error) {
	if s.scanner == nil || len(token) != 64 {
		return McpView{}, ErrInvalid
	}

	input, err := s.scanner.Resolve(token)
	if err != nil {
		return McpView{}, ErrConflict
	}

	s.writes.Lock()
	defer s.writes.Unlock()
	return s.save(ctx, "", input)
}

func (s *McpManager) Test(ctx context.Context, id string) ([]McpTool, string, error) {
	if _, err := uuid.Parse(id); err != nil {
		return nil, "", ErrInvalid
	}

	if s.tester == nil {
		return nil, "unavailable", nil
	}

	row, err := s.repo.GetMcpServer(ctx, model.McpServerID(id))
	if err != nil {
		return nil, "", err
	}

	config := McpConnection{
		Transport: row.Transport(),
		Command:   row.Command(),
		URL:       row.Url(),
	}
	if json.Unmarshal([]byte(row.ArgsJson()), &config.Args) != nil ||
		json.Unmarshal([]byte(row.EnvJson()), &config.Env) != nil ||
		json.Unmarshal([]byte(row.HeadersJson()), &config.Headers) != nil {
		return nil, "", ErrInvalid
	}

	tools, err := s.tester.Test(ctx, config)
	if err == nil {
		return tools, "ok", nil
	}
	if errors.Is(err, context.DeadlineExceeded) || errors.Is(ctx.Err(), context.DeadlineExceeded) {
		return nil, "timeout", nil
	}
	if errors.Is(err, exec.ErrNotFound) || errors.Is(err, os.ErrNotExist) {
		return nil, "command_not_found", nil
	}
	if errors.Is(err, ErrMcpAuthentication) {
		return nil, "authentication_failed", nil
	}
	return nil, "failed", nil
}

func mcpView(row model.McpServerSnapshot) (McpView, error) {
	var args []string
	var env, headers map[string]string
	if json.Unmarshal([]byte(row.ArgsJson), &args) != nil ||
		json.Unmarshal([]byte(row.EnvJson), &env) != nil ||
		json.Unmarshal([]byte(row.HeadersJson), &headers) != nil {
		return McpView{}, ErrInvalid
	}

	view := McpView{
		ID:          string(row.ID),
		Name:        row.Name,
		Transport:   row.Transport,
		Command:     row.Command,
		URL:         row.Url,
		Description: row.Description,
		Args:        args,
	}
	for key := range env {
		view.EnvNames = append(view.EnvNames, key)
	}
	for key := range headers {
		view.HeaderNames = append(view.HeaderNames, key)
	}
	sort.Strings(view.EnvNames)
	sort.Strings(view.HeaderNames)

	return view, nil
}

func (s *McpManager) List(ctx context.Context) ([]McpView, error) {
	var result []McpView
	token := ""
	for {
		page, err := s.repo.ListMcpServers(ctx, model.ListMcpServerQuery{
			PageSize:       100,
			PageToken:      token,
			SkipTotalCount: true,
		})
		if err != nil {
			return nil, err
		}

		for _, row := range page.Items {
			view, err := mcpView(row.Snapshot())
			if err != nil {
				return nil, err
			}
			result = append(result, view)
		}

		if page.NextPageToken == "" {
			return result, nil
		}
		token = page.NextPageToken
	}
}

func mcpVariables(values []McpVariable, previous string) (string, error) {
	old := map[string]string{}
	if previous != "" && json.Unmarshal([]byte(previous), &old) != nil {
		return "", ErrInvalid
	}

	if len(values) > 100 {
		return "", ErrInvalid
	}

	result := map[string]string{}
	for _, value := range values {
		name := strings.TrimSpace(value.Name)
		if name == "" || len(name) > 256 || strings.ContainsAny(name, "\x00\r\n=") {
			return "", ErrInvalid
		}

		if _, exists := result[name]; exists {
			return "", ErrInvalid
		}

		if value.Value == nil {
			v, ok := old[name]
			if !ok {
				return "", ErrInvalid
			}
			result[name] = v
		} else {
			if len(*value.Value) > 8192 || strings.ContainsRune(*value.Value, 0) {
				return "", ErrInvalid
			}
			result[name] = *value.Value
		}
	}

	data, err := json.Marshal(result)
	if err != nil {
		return "", err
	}
	return string(data), nil
}

func (s *McpManager) Save(ctx context.Context, id string, input McpInput) (McpView, error) {
	s.writes.Lock()
	defer s.writes.Unlock()
	return s.save(ctx, id, input)
}

func (s *McpManager) save(ctx context.Context, id string, input McpInput) (McpView, error) {
	input.Name = strings.TrimSpace(input.Name)
	if err := ValidateMcpInput(input); err != nil {
		return McpView{}, err
	}

	servers, err := s.List(ctx)
	if err != nil {
		return McpView{}, err
	}
	for _, server := range servers {
		if server.Name == input.Name && server.ID != id {
			return McpView{}, ErrConflict
		}
	}

	var old model.McpServerSnapshot
	if id != "" {
		if _, err := uuid.Parse(id); err != nil {
			return McpView{}, ErrInvalid
		}

		row, err := s.repo.GetMcpServer(ctx, model.McpServerID(id))
		if err != nil {
			return McpView{}, err
		}

		old = row.Snapshot()
		// The name is the client-side entry key. Keeping it stable prevents
		// renames racing with sync and leaving unmanaged entries behind.
		if old.Name != input.Name {
			return McpView{}, ErrConflict
		}
	}

	env, err := mcpVariables(input.Env, old.EnvJson)
	if err != nil {
		return McpView{}, err
	}

	headers, err := mcpVariables(input.Headers, old.HeadersJson)
	if err != nil {
		return McpView{}, err
	}

	args, err := json.Marshal(input.Args)
	if err != nil {
		return McpView{}, err
	}

	if id == "" {
		row, err := model.NewMcpServer(model.CreateMcpServerInput{
			Name:        input.Name,
			Transport:   input.Transport,
			Command:     input.Command,
			ArgsJson:    string(args),
			Url:         input.URL,
			EnvJson:     env,
			HeadersJson: headers,
			Description: input.Description,
		})
		if err != nil {
			return McpView{}, err
		}

		saved, err := s.repo.CreateMcpServer(ctx, row)
		if err != nil {
			if core.IsAlreadyExistsError(err) {
				return McpView{}, ErrConflict
			}
			return McpView{}, err
		}

		return mcpView(saved.Snapshot())
	}

	old.Name = input.Name
	old.Transport = input.Transport
	old.Command = input.Command
	old.ArgsJson = string(args)
	old.Url = input.URL
	old.EnvJson = env
	old.HeadersJson = headers
	old.Description = input.Description
	old.UpdateTime = core.Now()
	if err := s.repo.UpdateMcpServer(
		ctx,
		model.RebuildMcpServer(old),
		[]string{"name", "transport", "command", "argsJson", "url", "envJson", "headersJson", "description", "updateTime"},
	); err != nil {
		if core.IsAlreadyExistsError(err) {
			return McpView{}, ErrConflict
		}
		return McpView{}, err
	}

	return mcpView(old)
}

// ValidateMcpInput checks fields shared by manual entry and client imports.
func ValidateMcpInput(input McpInput) error {
	input.Name = strings.TrimSpace(input.Name)
	if input.Name == "" ||
		utf8.RuneCountInString(input.Name) > 128 ||
		len(input.Command) > 2048 ||
		len(input.URL) > 2048 ||
		utf8.RuneCountInString(input.Description) > 1024 ||
		len(input.Args) > 100 {
		return ErrInvalid
	}

	for _, arg := range input.Args {
		if len(arg) > 8192 || strings.ContainsRune(arg, 0) {
			return ErrInvalid
		}
	}

	switch input.Transport {
	case "stdio":
		if strings.TrimSpace(input.Command) == "" || input.URL != "" || len(input.Headers) > 0 {
			return ErrInvalid
		}
	case "http":
		parsed, err := url.Parse(input.URL)
		if err != nil ||
			(parsed.Scheme != "http" && parsed.Scheme != "https") ||
			parsed.Host == "" ||
			parsed.User != nil ||
			parsed.RawQuery != "" ||
			parsed.Fragment != "" ||
			input.Command != "" ||
			len(input.Args) > 0 ||
			len(input.Env) > 0 {
			return ErrInvalid
		}
	default:
		return ErrInvalid
	}

	return nil
}

func (s *McpManager) Delete(ctx context.Context, id string) error {
	s.writes.Lock()
	defer s.writes.Unlock()

	if _, err := uuid.Parse(id); err != nil {
		return ErrInvalid
	}

	err := s.repo.DeleteMcpServer(ctx, model.McpServerID(id))
	if errors.Is(err, repo.ErrMcpSyncConflict) {
		return ErrConflict
	}
	return err
}
