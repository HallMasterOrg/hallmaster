package main

import (
	"log/slog"
	"net/http"
	"os"
	"strconv"
	"time"

	"github.com/hallmasterorg/hallmaster/packages/proxy/internal/discordmock"
)

func main() {
	server := discordmock.New(discordmock.Config{
		GlobalLimit:  number("MOCK_GLOBAL_LIMIT", 50),
		BucketLimit:  number("MOCK_BUCKET_LIMIT", 5),
		BucketWindow: time.Duration(number("MOCK_BUCKET_WINDOW_MS", 2000)) * time.Millisecond,
		Latency:      time.Duration(number("MOCK_LATENCY_MS", 30)) * time.Millisecond,
	})
	slog.Info("fake Discord listening", "port", 3000)
	if err := (&http.Server{Addr: ":3000", Handler: server, ReadHeaderTimeout: 5 * time.Second}).ListenAndServe(); err != nil {
		slog.Error("fake Discord stopped", "err", err)
		os.Exit(1)
	}
}

func number(key string, fallback int) int {
	if value, err := strconv.Atoi(os.Getenv(key)); err == nil {
		return value
	}
	return fallback
}
