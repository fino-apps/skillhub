package repo

import (
	"context"
	"path/filepath"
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
