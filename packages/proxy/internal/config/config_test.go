package config

import (
	"log/slog"
	"strings"
	"testing"
	"time"
)

func TestLoadDefaults(t *testing.T) {
	cfg, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Port != "8080" || cfg.AdminPort != "9090" || cfg.Upstream.String() != "https://discord.com" {
		t.Errorf("addresses = %s %s %s", cfg.Port, cfg.AdminPort, cfg.Upstream)
	}
	if cfg.GlobalLimit != 50 || cfg.InvalidLimit != 10000 || cfg.MaxWait != 5*time.Second || cfg.LogLevel != slog.LevelInfo {
		t.Errorf("limits = %+v", cfg)
	}
}

func TestLoadReadsTheEnvironment(t *testing.T) {
	t.Setenv("PROXY_UPSTREAM_URL", "http://discord-mock:3000")
	t.Setenv("PROXY_GLOBAL_LIMIT", "500")
	t.Setenv("PROXY_MAX_WAIT", "2s")
	t.Setenv("PROXY_LOG_LEVEL", "debug")
	t.Setenv("PROXY_ADMIN_TOKEN", "token")

	cfg, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Upstream.Host != "discord-mock:3000" || cfg.GlobalLimit != 500 || cfg.MaxWait != 2*time.Second || cfg.LogLevel != slog.LevelDebug || cfg.AdminToken != "token" {
		t.Errorf("cfg = %+v", cfg)
	}
}

func TestLoadRejectsInvalidValues(t *testing.T) {
	t.Setenv("PROXY_GLOBAL_LIMIT", "0")
	t.Setenv("PROXY_MAX_WAIT", "soon")
	t.Setenv("PROXY_LOG_LEVEL", "loud")

	_, err := Load()
	if err == nil {
		t.Fatal("invalid values were accepted")
	}
	for _, key := range []string{"PROXY_GLOBAL_LIMIT", "PROXY_MAX_WAIT", "PROXY_LOG_LEVEL"} {
		if !strings.Contains(err.Error(), key) {
			t.Errorf("error %q does not name %s", err, key)
		}
	}
}

func TestLoadRejectsARelativeUpstream(t *testing.T) {
	t.Setenv("PROXY_UPSTREAM_URL", "discord.com")
	if _, err := Load(); err == nil {
		t.Fatal("a relative upstream was accepted")
	}
}
