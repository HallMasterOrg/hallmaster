package main

import (
	"context"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/hallmasterorg/hallmaster/packages/proxy/internal/config"
	"github.com/hallmasterorg/hallmaster/packages/proxy/internal/guard"
	"github.com/hallmasterorg/hallmaster/packages/proxy/internal/listen"
	"github.com/hallmasterorg/hallmaster/packages/proxy/internal/ratelimit"
	"github.com/hallmasterorg/hallmaster/packages/proxy/internal/server"
	"github.com/hallmasterorg/hallmaster/packages/proxy/internal/stats"
)

var version = "dev"

const (
	sweepInterval = 30 * time.Second
	idleTTL       = 10 * time.Minute
)

func main() {
	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "health":
			os.Exit(health())
		case "pause":
			pause()
			return
		}
	}

	cfg, err := config.Load()
	if err != nil {
		slog.Error("invalid configuration", "err", err)
		os.Exit(1)
	}
	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: cfg.LogLevel}))
	slog.SetDefault(logger)

	if err := run(cfg, logger); err != nil {
		logger.Error("proxy stopped", "err", err)
		os.Exit(1)
	}
}

func run(cfg *config.Config, logger *slog.Logger) error {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	clock := ratelimit.Monotonic()
	limiter := ratelimit.New(ratelimit.Config{
		GlobalLimit: cfg.GlobalLimit,
		MaxWait:     cfg.MaxWait,
		IdleTTL:     idleTTL,
	}, clock)
	shield := guard.New(cfg.InvalidLimit, clock)
	proxy := server.New(server.Options{
		Upstream:  cfg.Upstream,
		Transport: transport(cfg),
		Limiter:   limiter,
		Guard:     shield,
		Stats:     stats.New(),
		Logger:    logger,
	})

	startedAt := time.Now()
	var draining atomic.Bool
	admin := server.NewAdmin(server.AdminOptions{
		Token:          cfg.AdminToken,
		Snapshot:       func() server.Snapshot { return proxy.Snapshot(version, startedAt, cfg.MaxWait) },
		Ready:          func() bool { return !draining.Load() },
		SetGlobalLimit: limiter.SetGlobalLimit,
	})

	public := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           proxy,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       2 * time.Minute,
	}
	internal := &http.Server{
		Addr:              ":" + cfg.AdminPort,
		Handler:           admin.Handler(),
		ReadHeaderTimeout: 5 * time.Second,
	}

	shared, err := listen.Shared(ctx, public.Addr)
	if err != nil {
		return err
	}
	errs := make(chan error, 2)
	go func() {
		if err := public.Serve(shared); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errs <- err
		}
	}()
	go func() {
		if err := internal.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errs <- err
		}
	}()
	go sweep(ctx, limiter, shield)

	logger.Info("proxy listening", "port", cfg.Port, "admin_port", cfg.AdminPort,
		"upstream", cfg.Upstream.String(), "global_limit", cfg.GlobalLimit, "version", version)

	select {
	case err := <-errs:
		return err
	case <-ctx.Done():
	}

	logger.Info("draining", "timeout", cfg.ShutdownTimeout)
	draining.Store(true)
	shutdown, cancel := context.WithTimeout(context.Background(), cfg.ShutdownTimeout)
	defer cancel()
	err = public.Shutdown(shutdown)
	_ = internal.Shutdown(shutdown)
	return err
}

func pause() {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	<-ctx.Done()
}

func transport(cfg *config.Config) *http.Transport {
	return &http.Transport{
		DialContext: (&net.Dialer{
			Timeout:   10 * time.Second,
			KeepAlive: 30 * time.Second,
		}).DialContext,
		ForceAttemptHTTP2:     true,
		MaxIdleConns:          512,
		MaxIdleConnsPerHost:   256,
		IdleConnTimeout:       90 * time.Second,
		TLSHandshakeTimeout:   10 * time.Second,
		ResponseHeaderTimeout: cfg.UpstreamTimeout,
		ExpectContinueTimeout: time.Second,
	}
}

func sweep(ctx context.Context, limiter *ratelimit.Limiter, shield *guard.Guard) {
	ticker := time.NewTicker(sweepInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			limiter.Sweep()
			shield.Sweep()
		}
	}
}

func health() int {
	port := os.Getenv("PROXY_ADMIN_PORT")
	if port == "" {
		port = "9090"
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://127.0.0.1:"+port+"/healthz", nil)
	if err != nil {
		return 1
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return 1
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return 1
	}
	return 0
}
