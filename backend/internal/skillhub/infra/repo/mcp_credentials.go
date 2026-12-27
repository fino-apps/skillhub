package repo

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	port "github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
)

const (
	mcpCipherPrefix          = "enc:v1:"
	keychainExitItemNotFound = 44
)

type securityRunner func(args ...string) ([]byte, error)

func runSecurityCommand(args ...string) ([]byte, error) {
	return exec.Command("security", args...).Output() // #nosec G204 -- macOS security arguments are constructed internally and passed without a shell.
}

// McpCredentialCipher encrypts and decrypts MCP server env and header payloads.
type McpCredentialCipher struct {
	aead cipher.AEAD
}

// NewMcpCredentialCipher builds an AES-256-GCM cipher from a 32-byte key.
func NewMcpCredentialCipher(key []byte) (*McpCredentialCipher, error) {
	if len(key) != 32 {
		return nil, errors.New("mcp credential key must be 32 bytes")
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	return &McpCredentialCipher{aead: aead}, nil
}

// LoadOrCreateMcpKey loads the 32-byte master key from macOS Keychain when
// available, falling back to a 0600 key file inside keyDir.
func LoadOrCreateMcpKey(keyDir string) ([]byte, error) {
	if runtime.GOOS == "darwin" && os.Getenv("SKILLHUB_MCP_KEY_FILE_ONLY") != "1" {
		key, err := loadOrCreateKeychainKey()
		if err == nil {
			return key, nil
		}
		log.Printf("mcp credential keychain unavailable, falling back to file key: %v", err)
	}
	return loadOrCreateFileKey(filepath.Join(keyDir, "mcp-master.key"))
}

func loadOrCreateKeychainKey() ([]byte, error) {
	return loadOrCreateKeychainKeyWith(runSecurityCommand, os.Stat)
}

func loadOrCreateKeychainKeyWith(run securityRunner, stat func(string) (os.FileInfo, error)) ([]byte, error) {
	defaultOut, err := run("default-keychain")
	if err != nil {
		return nil, fmt.Errorf("default keychain unavailable: %w", err)
	}

	keychainPath := strings.Trim(strings.TrimSpace(string(defaultOut)), "\"")
	if keychainPath == "" {
		return nil, errors.New("default keychain path is empty")
	}
	if _, err := stat(keychainPath); err != nil {
		return nil, fmt.Errorf("default keychain file unavailable: %w", err)
	}

	out, err := run("find-generic-password", "-s", "skillhub", "-a", "mcp-master-key", "-w")
	if err == nil {
		raw, decErr := hex.DecodeString(strings.TrimSpace(string(out)))
		if decErr != nil || len(raw) != 32 {
			return nil, errors.New("invalid mcp master key in keychain")
		}
		return raw, nil
	}

	if !isKeychainItemNotFound(err) {
		return nil, fmt.Errorf("read keychain key failed: %w", err)
	}

	key := make([]byte, 32)
	if _, err := io.ReadFull(rand.Reader, key); err != nil {
		return nil, err
	}

	encoded := hex.EncodeToString(key)
	if _, err := run("add-generic-password", "-U", "-s", "skillhub", "-a", "mcp-master-key", "-w", encoded); err != nil {
		return nil, fmt.Errorf("write keychain key failed: %w", err)
	}
	return key, nil
}

func isKeychainItemNotFound(err error) bool {
	var exitErr *exec.ExitError
	return errors.As(err, &exitErr) && exitErr.ExitCode() == keychainExitItemNotFound
}

func loadOrCreateFileKey(path string) ([]byte, error) {
	data, err := os.ReadFile(path) // #nosec G304 -- path is the application-configured MCP master key file.
	if err == nil {
		raw, decErr := hex.DecodeString(strings.TrimSpace(string(data)))
		if decErr == nil && len(raw) == 32 {
			return raw, nil
		}
	}
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}

	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return nil, err
	}
	key := make([]byte, 32)
	if _, err := io.ReadFull(rand.Reader, key); err != nil {
		return nil, err
	}
	if err := os.WriteFile(path, []byte(hex.EncodeToString(key)+"\n"), 0o600); err != nil {
		return nil, err
	}
	return key, nil
}

func (c *McpCredentialCipher) Encrypt(plaintext string) (string, error) {
	if c == nil || plaintext == "" || strings.HasPrefix(plaintext, mcpCipherPrefix) {
		return plaintext, nil
	}
	nonce := make([]byte, c.aead.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", err
	}
	sealed := c.aead.Seal(nonce, nonce, []byte(plaintext), nil)
	return mcpCipherPrefix + base64.RawStdEncoding.EncodeToString(sealed), nil
}

func (c *McpCredentialCipher) Decrypt(value string) (string, error) {
	if c == nil || value == "" || !strings.HasPrefix(value, mcpCipherPrefix) {
		return value, nil
	}
	payload, err := base64.RawStdEncoding.DecodeString(strings.TrimPrefix(value, mcpCipherPrefix))
	if err != nil {
		return "", err
	}
	nonceSize := c.aead.NonceSize()
	if len(payload) < nonceSize {
		return "", errors.New("invalid encrypted mcp credential payload")
	}
	plain, err := c.aead.Open(nil, payload[:nonceSize], payload[nonceSize:], nil)
	if err != nil {
		return "", err
	}
	return string(plain), nil
}

type encryptedMcpServerRepo struct {
	port.IMcpServerRepo
	cipher *McpCredentialCipher
}

// WithMcpCredentialEncryption encrypts env_json and headers_json at rest
// while keeping legacy plaintext rows readable.
func WithMcpCredentialEncryption(store port.IMcpServerRepo, cipher *McpCredentialCipher) port.IMcpServerRepo {
	if cipher == nil {
		return store
	}
	return &encryptedMcpServerRepo{
		IMcpServerRepo: store,
		cipher:         cipher,
	}
}

func (r *encryptedMcpServerRepo) GetMcpServer(ctx context.Context, id model.McpServerID) (*model.McpServer, error) {
	row, err := r.IMcpServerRepo.GetMcpServer(ctx, id)
	if err != nil {
		return nil, err
	}
	return r.decryptEntity(row)
}

func (r *encryptedMcpServerRepo) ListMcpServers(ctx context.Context, query model.ListMcpServerQuery) (model.ListMcpServerResult, error) {
	res, err := r.IMcpServerRepo.ListMcpServers(ctx, query)
	if err != nil {
		return model.ListMcpServerResult{}, err
	}
	for i := range res.Items {
		decrypted, err := r.decryptEntity(res.Items[i])
		if err != nil {
			return model.ListMcpServerResult{}, err
		}
		res.Items[i] = decrypted
	}
	return res, nil
}

func (r *encryptedMcpServerRepo) CreateMcpServer(ctx context.Context, entity *model.McpServer) (*model.McpServer, error) {
	encrypted, err := r.encryptEntity(entity)
	if err != nil {
		return nil, err
	}
	created, err := r.IMcpServerRepo.CreateMcpServer(ctx, encrypted)
	if err != nil {
		return nil, err
	}
	return r.decryptEntity(created)
}

func (r *encryptedMcpServerRepo) UpdateMcpServer(ctx context.Context, entity *model.McpServer, updateMask []string) error {
	encrypted, err := r.encryptEntity(entity)
	if err != nil {
		return err
	}
	return r.IMcpServerRepo.UpdateMcpServer(ctx, encrypted, updateMask)
}

func (r *encryptedMcpServerRepo) encryptEntity(entity *model.McpServer) (*model.McpServer, error) {
	if entity == nil {
		return nil, nil
	}
	snap := entity.Snapshot()
	env, err := r.cipher.Encrypt(snap.EnvJson)
	if err != nil {
		return nil, err
	}
	headers, err := r.cipher.Encrypt(snap.HeadersJson)
	if err != nil {
		return nil, err
	}
	snap.EnvJson = env
	snap.HeadersJson = headers
	return model.RebuildMcpServer(snap), nil
}

func (r *encryptedMcpServerRepo) decryptEntity(entity *model.McpServer) (*model.McpServer, error) {
	if entity == nil {
		return nil, nil
	}
	snap := entity.Snapshot()
	env, err := r.cipher.Decrypt(snap.EnvJson)
	if err != nil {
		return nil, err
	}
	headers, err := r.cipher.Decrypt(snap.HeadersJson)
	if err != nil {
		return nil, err
	}
	snap.EnvJson = env
	snap.HeadersJson = headers
	return model.RebuildMcpServer(snap), nil
}
