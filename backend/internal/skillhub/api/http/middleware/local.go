package middleware

import (
	"net"
	"net/http"
	"net/url"
	"strings"

	"github.com/fino-io/finokit/config"
	nserver "github.com/fino-io/gokit/server"
)

// Local protection applies to registered HTTP bindings when the service is
// configured for loopback. Failure to read the configuration is fail-closed.
func localProtectionMiddleware(Route) []Middleware {
	var cfg nserver.Config
	if err := config.ScanFrom(&cfg, "skillhubServer", "server"); err == nil {
		host, _, err := net.SplitHostPort(cfg.HttpAddr)
		if err == nil && host != "127.0.0.1" {
			return nil
		}
	}
	return []Middleware{protectLocalHTTP}
}

func protectLocalHTTP(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host, _, err := net.SplitHostPort(r.Host)
		if err != nil {
			host = r.Host
		}
		host = strings.Trim(host, "[]")
		if host != "localhost" && host != "127.0.0.1" && host != "::1" {
			http.Error(w, "Invalid host", http.StatusForbidden)
			return
		}
		if origin := r.Header.Get("Origin"); origin != "" {
			u, err := url.Parse(origin)
			if err != nil || u.Scheme != "http" || u.Host != r.Host || u.User != nil || u.Path != "" || u.RawQuery != "" || u.Fragment != "" {
				http.Error(w, "Invalid origin", http.StatusForbidden)
				return
			}
		} else if site := r.Header.Get("Sec-Fetch-Site"); site != "" && site != "same-origin" && site != "none" {
			http.Error(w, "Invalid origin", http.StatusForbidden)
			return
		}
		next.ServeHTTP(w, r)
	})
}
