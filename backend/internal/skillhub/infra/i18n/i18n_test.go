package i18n

import (
	"context"
	"testing"

	"github.com/fino-apps/skillhub/backend/pkg/errcode"
	"github.com/fino-io/finokit/errorx"
	localemw "github.com/fino-io/gokit/middleware/locale"
	"github.com/stretchr/testify/require"
)

func TestBundleValid(t *testing.T) {
	require.NoError(t, Bundle().Validate())
}

func TestResolveLocale(t *testing.T) {
	tests := []struct {
		name string
		raw  string
		want string
	}{
		{name: "empty defaults", raw: "", want: "zh-CN"},
		{name: "exact english", raw: "en-US", want: "en-US"},
		{name: "accept language", raw: "fr-FR,en;q=0.9,zh-CN;q=0.5", want: "en-US"},
		{name: "unsupported defaults", raw: "ja-JP", want: "zh-CN"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			ctx := localemw.WithLocale(context.Background(), tt.raw)
			got, ok, err := ResolveLocale(ctx, nil)
			require.NoError(t, err)
			require.True(t, ok)
			require.Equal(t, tt.want, got)
		})
	}
}

func TestResolveErrorMessage(t *testing.T) {
	err := errcode.NewSkillhubRequestValidationFailed(
		errorx.WithMessageParam("field", "name"),
		errorx.WithMessageParam("rule", "required"),
	)

	zhCtx := localemw.WithLocale(context.Background(), "zh-CN")
	enCtx := localemw.WithLocale(context.Background(), "en-US")

	require.Equal(t, "参数 name 校验失败：required", ResolveErrorMessage(zhCtx, err, err.Error()))
	require.Equal(t, "Invalid name: validation failed on required", ResolveErrorMessage(enCtx, err, err.Error()))
	require.Equal(t, "raw fallback", ResolveErrorMessage(enCtx, nil, "raw fallback"))

	withExtra := errcode.NewPlatformBadRequest(errorx.WithExtraMessage("target exists"))
	require.Equal(t, "请求参数无效,target exists", ResolveErrorMessage(zhCtx, withExtra, withExtra.Error()))
	require.Equal(t, "Bad request,target exists", ResolveErrorMessage(enCtx, withExtra, withExtra.Error()))
}
