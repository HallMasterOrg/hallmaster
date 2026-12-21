//go:build linux && (amd64 || arm64)

package listen

import (
	"io"
	"net"
	"net/http"
	"testing"
	"time"
)

func serve(t *testing.T, l net.Listener, name string) *http.Server {
	t.Helper()
	srv := &http.Server{
		Handler:           http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, name) }),
		ReadHeaderTimeout: time.Second,
	}
	go func() { _ = srv.Serve(l) }()
	return srv
}

func get(t *testing.T, addr string) (string, error) {
	t.Helper()
	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, "http://"+addr, nil)
	if err != nil {
		return "", err
	}
	req.Close = true
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	return string(body), err
}

func TestTwoProcessesShareThePortAndHandOver(t *testing.T) {
	first, err := Shared(t.Context(), "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := first.Addr().String()
	second, err := Shared(t.Context(), addr)
	if err != nil {
		t.Fatalf("a second listener could not share %s: %v", addr, err)
	}

	old := serve(t, first, "old")
	current := serve(t, second, "new")
	t.Cleanup(func() { _ = current.Close() })

	seen := map[string]int{}
	for range 200 {
		name, err := get(t, addr)
		if err != nil {
			t.Fatalf("request failed while both listened: %v", err)
		}
		seen[name]++
	}
	if seen["old"] == 0 || seen["new"] == 0 {
		t.Fatalf("connections were not spread across the listeners: %v", seen)
	}

	if err := old.Shutdown(t.Context()); err != nil {
		t.Fatal(err)
	}
	for range 50 {
		if name, err := get(t, addr); err != nil || name != "new" {
			t.Fatalf("after the hand over got %q (%v)", name, err)
		}
	}
}
