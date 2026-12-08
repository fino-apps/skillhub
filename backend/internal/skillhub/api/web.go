package api

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/api/endpoint"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/api/endpoint/middleware"
	apihttp "github.com/fino-apps/skillhub/backend/internal/skillhub/api/http"
	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
	gokitmetrics "github.com/fino-io/gokit/metrics"
	nserver "github.com/fino-io/gokit/server"
	"go.opentelemetry.io/otel/trace"
)

func localHost(host string) bool {
	name, _, err := net.SplitHostPort(host)
	if err != nil {
		name = host
	}
	name = strings.Trim(name, "[]")
	return name == "localhost" || name == "127.0.0.1" || name == "::1"
}

func localWebHandler(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if !localHost(r.Host) {
			http.Error(w, "Invalid host", http.StatusForbidden)
			return
		}
		if origin != "" {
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

// RunWebContext serves the application transports. Local mode protects the
// browser API and exposes only loopback HTTP; remote mode retains Fino's
// HTTP, gRPC, debug and discovery behavior.
func RunWebContext(ctx context.Context, cfg nserver.Config, service pb.SkillhubServiceServer, tracer trace.Tracer, instrumentation *gokitmetrics.Instrumentation, local bool) error {
	if !local {
		return RunContext(ctx, cfg, service, tracer, instrumentation)
	}
	if service == nil || tracer == nil {
		return errors.New("service and tracer are required")
	}
	if instrumentation == nil {
		instrumentation = gokitmetrics.Disabled()
	}
	host, _, err := net.SplitHostPort(cfg.HttpAddr)
	if err != nil || host != "127.0.0.1" {
		return errors.New("本机 Web 必须绑定 127.0.0.1")
	}
	endpoints := middleware.WrapEndpoints(endpoint.NewEndpoints(service), middleware.DefaultOptions(tracer))
	handler := apihttp.NewHandler(endpoints, tracer, instrumentation.HTTPMiddleware)
	return serveLocalHTTP(ctx, cfg.HttpAddr, localWebHandler(handler))
}

func serveLocalHTTP(ctx context.Context, address string, handler http.Handler) error {
	listener, err := net.Listen("tcp4", address)
	if err != nil {
		return err
	}
	server := &http.Server{Handler: handler, ReadHeaderTimeout: 5 * time.Second}
	done := make(chan error, 1)
	go func() { done <- server.Serve(listener) }()
	select {
	case err := <-done:
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}
		return err
	case <-ctx.Done():
		shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := server.Shutdown(shutdown); err != nil {
			return errors.Join(err, server.Close())
		}
		return nil
	}
}
