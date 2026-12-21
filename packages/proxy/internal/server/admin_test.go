package server

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func adminFixture(ready bool) http.Handler {
	snapshot := func() Snapshot {
		return Snapshot{Version: "test", Requests: 12, GlobalLimit: 50, Statuses: map[string]int64{"2xx": 10, "4xx": 2}}
	}
	return NewAdmin(AdminOptions{Token: "secret", Snapshot: snapshot, Ready: func() bool { return ready }}).Handler()
}

func call(t *testing.T, h http.Handler, path, auth string) *httptest.ResponseRecorder {
	t.Helper()
	return send(t, h, http.MethodGet, path, auth, "")
}

func send(t *testing.T, h http.Handler, method, path, auth, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequestWithContext(t.Context(), method, path, strings.NewReader(body))
	if auth != "" {
		req.Header.Set("Authorization", auth)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, req)
	return w
}

func TestHealthFollowsReadiness(t *testing.T) {
	if w := call(t, adminFixture(true), "/healthz", ""); w.Code != http.StatusOK {
		t.Fatalf("ready proxy answered %d", w.Code)
	}
	if w := call(t, adminFixture(false), "/healthz", ""); w.Code != http.StatusServiceUnavailable {
		t.Fatalf("draining proxy answered %d", w.Code)
	}
}

func TestStatsNeedTheAdminToken(t *testing.T) {
	h := adminFixture(true)
	for _, auth := range []string{"", "Bearer wrong", "secret"} {
		if w := call(t, h, "/stats", auth); w.Code != http.StatusUnauthorized {
			t.Errorf("auth %q answered %d", auth, w.Code)
		}
	}
	if w := call(t, NewAdmin(AdminOptions{}).Handler(), "/stats", "Bearer "); w.Code != http.StatusUnauthorized {
		t.Errorf("an empty admin token opened the stats: %d", w.Code)
	}

	w := call(t, h, "/stats", "Bearer secret")
	var s Snapshot
	if err := json.NewDecoder(w.Body).Decode(&s); err != nil || w.Code != http.StatusOK || s.Requests != 12 {
		t.Fatalf("stats answered %d %+v (%v)", w.Code, s, err)
	}
}

func TestMetricsUseThePrometheusFormat(t *testing.T) {
	f := newFixture(t, benchmarkUpstream(), 50, time.Second, true)
	f.do(t, cluster(), http.MethodGet, "/api/v10/users/@me", token)
	admin := NewAdmin(AdminOptions{Token: "secret", Snapshot: func() Snapshot { return f.proxy.Snapshot("test", time.Now(), time.Second) }, Ready: func() bool { return true }})

	w := call(t, admin.Handler(), "/metrics", "Bearer secret")
	body, _ := io.ReadAll(w.Body)
	for _, line := range []string{
		"hallmaster_proxy_requests_total 1",
		`hallmaster_proxy_responses_total{class="2xx"} 1`,
		`hallmaster_proxy_rate_limited_total{origin="proxy"} 0`,
		"hallmaster_proxy_invalid_requests_limit 10000",
		"hallmaster_proxy_global_limit 50",
		`hallmaster_proxy_queue_wait_seconds_bucket{le="+Inf"} 1`,
		"hallmaster_proxy_upstream_latency_seconds_count 1",
	} {
		if !strings.Contains(string(body), line+"\n") {
			t.Errorf("metrics miss %q", line)
		}
	}
}

func TestGlobalLimitChangesLive(t *testing.T) {
	var applied int
	h := NewAdmin(AdminOptions{Token: "secret", SetGlobalLimit: func(limit int) { applied = limit }}).Handler()

	if w := send(t, h, http.MethodPut, "/global-limit", "", `{"globalLimit":120}`); w.Code != http.StatusUnauthorized {
		t.Fatalf("an anonymous change answered %d", w.Code)
	}
	for _, body := range []string{`{"globalLimit":0}`, `{"globalLimit":100001}`, `nope`} {
		if w := send(t, h, http.MethodPut, "/global-limit", "Bearer secret", body); w.Code != http.StatusBadRequest {
			t.Errorf("body %s answered %d", body, w.Code)
		}
	}
	if applied != 0 {
		t.Fatalf("an invalid change applied %d", applied)
	}
	if w := send(t, h, http.MethodPut, "/global-limit", "Bearer secret", `{"globalLimit":120}`); w.Code != http.StatusOK || applied != 120 {
		t.Fatalf("change answered %d and applied %d", w.Code, applied)
	}
}
