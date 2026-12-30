package i18n

import (
	"context"
	"embed"
	"strconv"
	"strings"
	"sync"

	"github.com/fino-io/finokit/errorx"
	finokiti18n "github.com/fino-io/finokit/i18n"
	localemw "github.com/fino-io/gokit/middleware/locale"
)

const DefaultLocale = "zh-CN"

//go:embed locales/*.yaml
var localeFiles embed.FS

var loadBundle = sync.OnceValues(func() (*finokiti18n.Bundle, error) {
	return finokiti18n.New(DefaultLocale, localeFiles, "locales/*.yaml")
})

// Bundle returns the embedded message bundle.
func Bundle() *finokiti18n.Bundle {
	b, err := loadBundle()
	if err != nil {
		panic(err)
	}
	return b
}

// ResolveLocale normalizes the request locale using the embedded catalog tags.
func ResolveLocale(ctx context.Context, req any) (string, bool, error) {
	b := Bundle()
	raw, ok := localemw.LocaleFromContext(ctx)
	if !ok {
		raw, ok = localemw.ResolveFromBase(req)
	}
	if ok {
		if matched, found := b.Match(raw); found {
			return matched, true, nil
		}
	}
	return b.DefaultLocale(), true, nil
}

// ResolveErrorMessage translates errorx codes using the locale in ctx.
func ResolveErrorMessage(ctx context.Context, err error, fallback string) string {
	coded, ok := errorx.From(err)
	if !ok {
		return fallback
	}
	b := Bundle()
	locale, ok := localemw.LocaleFromContext(ctx)
	if !ok {
		locale = b.DefaultLocale()
	}

	key := "errcode." + strconv.FormatInt(int64(coded.Code()), 10)
	var params finokiti18n.Params
	if msgParams := coded.MessageParams(); len(msgParams) > 0 {
		params = make(finokiti18n.Params, len(msgParams))
		for k, v := range msgParams {
			params[k] = v
		}
	}

	rendered := b.Render(locale, key, params)
	if rendered == key {
		return fallback
	}
	if extra := splitExtraMessage(coded.Code(), fallback); extra != "" {
		return rendered + "," + extra
	}
	return rendered
}

var defaultErrorMessages = map[int32]string{
	100060400: "bad request",
	100060401: "authentication required",
	100060403: "permission denied",
	100060404: "resource not found",
	100060409: "resource conflict",
	100060429: "too many requests",
	100060500: "internal server error",
	100060502: "bad gateway",
	100060503: "service unavailable",
	100060504: "gateway timeout",
	100061001: "request is required",
	100061012: "resource not found",
}

func splitExtraMessage(code int32, fallback string) string {
	base, ok := defaultErrorMessages[code]
	if !ok {
		return ""
	}
	if extra, found := strings.CutPrefix(fallback, base+","); found {
		return extra
	}
	return ""
}
