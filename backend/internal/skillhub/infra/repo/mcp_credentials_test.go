package repo

import (
	"context"
	"encoding/hex"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/stretchr/testify/require"
)

func TestMcpCredentialEncryptionRoundTripAndLegacy(t *testing.T) {
	key, err := loadOrCreateFileKey(filepath.Join(t.TempDir(), "mcp-master.key"))
	require.NoError(t, err)
	cipher, err := NewMcpCredentialCipher(key)
	require.NoError(t, err)

	rawStore := NewMemoryMcpServerRepo(nil)
	store := WithMcpCredentialEncryption(rawStore, cipher)
	ctx := context.Background()

	// 1. Create encrypts env/headers in underlying store while returning plaintext.
	created, err := store.CreateMcpServer(ctx, model.RebuildMcpServer(model.McpServerSnapshot{
		ID:          "srv-1",
		Name:        "github",
		Transport:   "http",
		Url:         "https://example.test/mcp",
		EnvJson:     `{"TOKEN":"secret-env-val"}`,
		HeadersJson: `{"Authorization":"Bearer secret-hdr-val"}`,
	}))
	require.NoError(t, err)
	require.Equal(t, `{"TOKEN":"secret-env-val"}`, created.EnvJson())
	require.Equal(t, `{"Authorization":"Bearer secret-hdr-val"}`, created.HeadersJson())

	storedRaw, err := rawStore.GetMcpServer(ctx, "srv-1")
	require.NoError(t, err)
	require.True(t, strings.HasPrefix(storedRaw.EnvJson(), mcpCipherPrefix))
	require.True(t, strings.HasPrefix(storedRaw.HeadersJson(), mcpCipherPrefix))
	require.NotContains(t, storedRaw.EnvJson(), "secret-env-val")
	require.NotContains(t, storedRaw.HeadersJson(), "secret-hdr-val")

	// 2. Get and List decrypt transparently.
	fetched, err := store.GetMcpServer(ctx, "srv-1")
	require.NoError(t, err)
	require.Equal(t, `{"TOKEN":"secret-env-val"}`, fetched.EnvJson())

	listed, err := store.ListMcpServers(ctx, model.ListMcpServerQuery{})
	require.NoError(t, err)
	require.Len(t, listed.Items, 1)
	require.Equal(t, `{"Authorization":"Bearer secret-hdr-val"}`, listed.Items[0].HeadersJson())

	// 3. Legacy plaintext rows remain readable without migration errors.
	_, err = rawStore.CreateMcpServer(ctx, model.RebuildMcpServer(model.McpServerSnapshot{
		ID:          "srv-legacy",
		Name:        "legacy",
		Transport:   "stdio",
		Command:     "npx",
		EnvJson:     `{"API_KEY":"legacy-plain"}`,
		HeadersJson: `{}`,
	}))
	require.NoError(t, err)

	legacyFetched, err := store.GetMcpServer(ctx, "srv-legacy")
	require.NoError(t, err)
	require.Equal(t, `{"API_KEY":"legacy-plain"}`, legacyFetched.EnvJson())
}

func TestLoadOrCreateKeychainKeySkipsWriteWhenUnavailable(t *testing.T) {
	t.Run("default keychain command fails", func(t *testing.T) {
		var calls []string
		run := func(args ...string) ([]byte, error) {
			calls = append(calls, args[0])
			return nil, errors.New("no default keychain")
		}

		_, err := loadOrCreateKeychainKeyWith(run, os.Stat)
		require.Error(t, err)
		require.Equal(t, []string{"default-keychain"}, calls)
	})

	t.Run("default keychain file missing", func(t *testing.T) {
		missingPath := filepath.Join(t.TempDir(), "login.keychain-db")
		var calls []string
		run := func(args ...string) ([]byte, error) {
			calls = append(calls, args[0])
			return []byte(`    "` + missingPath + "\"\n"), nil
		}

		_, err := loadOrCreateKeychainKeyWith(run, os.Stat)
		require.Error(t, err)
		require.Equal(t, []string{"default-keychain"}, calls)
	})

	t.Run("find returns non-not-found error", func(t *testing.T) {
		keychainFile := filepath.Join(t.TempDir(), "login.keychain-db")
		require.NoError(t, os.WriteFile(keychainFile, nil, 0o600))

		var calls []string
		run := func(args ...string) ([]byte, error) {
			calls = append(calls, args[0])
			if args[0] == "default-keychain" {
				return []byte(`    "` + keychainFile + "\"\n"), nil
			}
			return nil, errors.New("keychain locked")
		}

		_, err := loadOrCreateKeychainKeyWith(run, os.Stat)
		require.Error(t, err)
		require.Equal(t, []string{"default-keychain", "find-generic-password"}, calls)
	})

	t.Run("find returns invalid key payload", func(t *testing.T) {
		keychainFile := filepath.Join(t.TempDir(), "login.keychain-db")
		require.NoError(t, os.WriteFile(keychainFile, nil, 0o600))

		var calls []string
		run := func(args ...string) ([]byte, error) {
			calls = append(calls, args[0])
			if args[0] == "default-keychain" {
				return []byte(`    "` + keychainFile + "\"\n"), nil
			}
			return []byte("not-a-valid-hex-key\n"), nil
		}

		_, err := loadOrCreateKeychainKeyWith(run, os.Stat)
		require.Error(t, err)
		require.Equal(t, []string{"default-keychain", "find-generic-password"}, calls)
	})

	t.Run("find returns item not found creates key", func(t *testing.T) {
		keychainFile := filepath.Join(t.TempDir(), "login.keychain-db")
		require.NoError(t, os.WriteFile(keychainFile, nil, 0o600))

		var calls []string
		var storedHex string
		run := func(args ...string) ([]byte, error) {
			calls = append(calls, args[0])
			switch args[0] {
			case "default-keychain":
				return []byte(`    "` + keychainFile + "\"\n"), nil
			case "find-generic-password":
				return nil, exitCodeError(t, keychainExitItemNotFound)
			case "add-generic-password":
				storedHex = args[len(args)-1]
				return nil, nil
			default:
				return nil, errors.New("unexpected command")
			}
		}

		key, err := loadOrCreateKeychainKeyWith(run, os.Stat)
		require.NoError(t, err)
		require.Len(t, key, 32)
		require.Equal(t, hex.EncodeToString(key), storedHex)
		require.Equal(t, []string{"default-keychain", "find-generic-password", "add-generic-password"}, calls)
	})
}

func exitCodeError(t *testing.T, code int) error {
	t.Helper()
	err := exec.Command("sh", "-c", "exit "+strconv.Itoa(code)).Run()
	var exitErr *exec.ExitError
	require.ErrorAs(t, err, &exitErr)
	require.Equal(t, code, exitErr.ExitCode())
	return err
}
