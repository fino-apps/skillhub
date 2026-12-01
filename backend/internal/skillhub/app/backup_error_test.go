package app

import (
	"testing"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	nhttp "github.com/fino-io/gokit/transport/http"
	"github.com/stretchr/testify/require"
)

func TestInvalidBackupSnapshotMessage(t *testing.T) {
	err := failure(&service.InvalidBackupSnapshot{VersionID: model.SkillVersionID("example-version")})
	require.Equal(t, "bad request,版本 example-version 的快照无效，请先修复", nhttp.CoreErrorFromError(err).GetMessage())
}
