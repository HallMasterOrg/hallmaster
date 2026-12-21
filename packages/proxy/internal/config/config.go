package config

import (
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"os"
	"strconv"
	"time"
)

type Config struct {
	Port            string
	AdminPort       string
	AdminToken      string
	Upstream        *url.URL
	GlobalLimit     int
	InvalidLimit    int
	MaxWait         time.Duration
	UpstreamTimeout time.Duration
	ShutdownTimeout time.Duration
	LogLevel        slog.Level
}

func Load() (*Config, error) {
	upstream, err := url.Parse(env("PROXY_UPSTREAM_URL", "https://discord.com"))
	if err != nil || upstream.Scheme == "" || upstream.Host == "" {
		return nil, fmt.Errorf("PROXY_UPSTREAM_URL must be an absolute URL")
	}

	cfg := &Config{
		Port:       env("PROXY_PORT", "8080"),
		AdminPort:  env("PROXY_ADMIN_PORT", "9090"),
		AdminToken: os.Getenv("PROXY_ADMIN_TOKEN"),
		Upstream:   upstream,
	}

	var errs []error
	cfg.GlobalLimit = positive("PROXY_GLOBAL_LIMIT", 50, &errs)
	cfg.InvalidLimit = positive("PROXY_INVALID_LIMIT", 10000, &errs)
	cfg.MaxWait = duration("PROXY_MAX_WAIT", 5*time.Second, &errs)
	cfg.UpstreamTimeout = duration("PROXY_UPSTREAM_TIMEOUT", 30*time.Second, &errs)
	cfg.ShutdownTimeout = duration("PROXY_SHUTDOWN_TIMEOUT", 10*time.Second, &errs)
	if err := cfg.LogLevel.UnmarshalText([]byte(env("PROXY_LOG_LEVEL", "info"))); err != nil {
		errs = append(errs, fmt.Errorf("PROXY_LOG_LEVEL: %w", err))
	}

	if err := errors.Join(errs...); err != nil {
		return nil, err
	}
	return cfg, nil
}

func env(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}

func positive(key string, fallback int, errs *[]error) int {
	value := os.Getenv(key)
	if value == "" {
		return fallback
	}
	parsed, err := strconv.Atoi(value)
	if err != nil || parsed <= 0 {
		*errs = append(*errs, fmt.Errorf("%s must be a positive integer", key))
	}
	return parsed
}

func duration(key string, fallback time.Duration, errs *[]error) time.Duration {
	value := os.Getenv(key)
	if value == "" {
		return fallback
	}
	parsed, err := time.ParseDuration(value)
	if err != nil || parsed <= 0 {
		*errs = append(*errs, fmt.Errorf("%s must be a positive duration such as 5s", key))
	}
	return parsed
}
