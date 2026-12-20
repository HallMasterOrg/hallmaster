package server

import (
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/hallmasterorg/hallmaster/packages/proxy/internal/discordmock"
	"github.com/hallmasterorg/hallmaster/packages/proxy/internal/guard"
	"github.com/hallmasterorg/hallmaster/packages/proxy/internal/ratelimit"
	"github.com/hallmasterorg/hallmaster/packages/proxy/internal/stats"
)

const token = "Bot test-token"

type fixture struct {
	proxy   *Proxy
	server  *httptest.Server
	limiter *ratelimit.Limiter
	guard   *guard.Guard
}

func newFixture(t testing.TB, upstream http.Handler, globalLimit int, maxWait time.Duration, limited bool) *fixture {
	t.Helper()
	discord := httptest.NewServer(upstream)
	t.Cleanup(discord.Close)
	target, _ := url.Parse(discord.URL)

	clock := ratelimit.Monotonic()
	f := &fixture{guard: guard.New(10000, clock)}
	opts := Options{
		Upstream:  target,
		Transport: &http.Transport{MaxIdleConnsPerHost: 256},
		Stats:     stats.New(),
		Logger:    slog.New(slog.DiscardHandler),
	}
	if limited {
		f.limiter = ratelimit.New(ratelimit.Config{GlobalLimit: globalLimit, MaxWait: maxWait, IdleTTL: time.Minute}, clock)
		opts.Limiter = f.limiter
		opts.Guard = f.guard
	}
	f.proxy = New(opts)
	f.server = httptest.NewServer(f.proxy)
	t.Cleanup(f.server.Close)
	return f
}

type answer struct {
	StatusCode int
	Header     http.Header
}

func (f *fixture) do(t testing.TB, client *http.Client, method, path, auth string) answer {
	t.Helper()
	req, _ := http.NewRequestWithContext(t.Context(), method, f.server.URL+path, nil)
	if auth != "" {
		req.Header.Set("Authorization", auth)
	}
	resp, err := client.Do(req)
	if err != nil {
		t.Fatalf("%s %s: %v", method, path, err)
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, resp.Body)
	return answer{StatusCode: resp.StatusCode, Header: resp.Header}
}

func cluster() *http.Client {
	return &http.Client{Transport: &http.Transport{MaxIdleConnsPerHost: 64}, Timeout: 30 * time.Second}
}

func hammer(t *testing.T, f *fixture, clusters, requests int, path func(cluster, request int) string) map[int]int {
	t.Helper()
	var mu sync.Mutex
	statuses := map[int]int{}
	var wg sync.WaitGroup
	for c := range clusters {
		client := cluster()
		for i := range requests {
			wg.Go(func() {
				resp := f.do(t, client, http.MethodPost, path(c, i), token)
				mu.Lock()
				statuses[resp.StatusCode]++
				mu.Unlock()
			})
		}
	}
	wg.Wait()
	return statuses
}

func TestForwardsRequestsUntouched(t *testing.T) {
	var got *http.Request
	var body string
	f := newFixture(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = r
		raw, _ := io.ReadAll(r.Body)
		body = string(raw)
		w.Header().Set("X-RateLimit-Limit", "5")
		w.Header().Set("X-RateLimit-Remaining", "4")
		w.Header().Set("X-RateLimit-Reset-After", "1")
		w.Header().Set("X-Custom", "kept")
		w.WriteHeader(http.StatusCreated)
		_, _ = io.WriteString(w, `{"id": "42"}`)
	}), 50, time.Second, true)

	req, _ := http.NewRequestWithContext(t.Context(), http.MethodPost, f.server.URL+"/api/v10/channels/1/messages?wait=true", strings.NewReader(`{"content": "hi"}`))
	req.Header.Set("Authorization", token)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Audit-Log-Reason", "testing")
	req.Header.Set("Proxy-Authorization", "secret")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	answer, _ := io.ReadAll(resp.Body)

	if got.Method != http.MethodPost || got.URL.Path != "/api/v10/channels/1/messages" || got.URL.RawQuery != "wait=true" {
		t.Errorf("upstream got %s %s?%s", got.Method, got.URL.Path, got.URL.RawQuery)
	}
	if body != `{"content": "hi"}` {
		t.Errorf("upstream body = %q", body)
	}
	if got.Header.Get("Authorization") != token || got.Header.Get("X-Audit-Log-Reason") != "testing" {
		t.Errorf("upstream headers = %v", got.Header)
	}
	if got.Header.Get("Proxy-Authorization") != "" || got.Header.Get("X-Forwarded-For") != "" {
		t.Errorf("hop or forwarding headers reached Discord: %v", got.Header)
	}
	if resp.StatusCode != http.StatusCreated || string(answer) != `{"id": "42"}` {
		t.Errorf("bot got %d %q", resp.StatusCode, answer)
	}
	if resp.Header.Get("X-Custom") != "kept" || resp.Header.Get("X-RateLimit-Remaining") != "4" {
		t.Errorf("bot headers = %v", resp.Header)
	}
}

func TestClustersHammeringOneRouteNeverHitA429(t *testing.T) {
	discord := discordmock.New(discordmock.Config{GlobalLimit: 1000, BucketLimit: 5, BucketWindow: 250 * time.Millisecond})
	f := newFixture(t, discord, 1000, 10*time.Second, true)

	started := time.Now()
	statuses := hammer(t, f, 4, 10, func(int, int) string { return "/api/v10/channels/1/messages" })
	elapsed := time.Since(started)

	if statuses[http.StatusOK] != 40 || discord.RateLimited() != 0 {
		t.Fatalf("statuses = %v, Discord 429s = %d", statuses, discord.RateLimited())
	}
	if elapsed < 1500*time.Millisecond {
		t.Fatalf("40 requests on a 5 per 250ms bucket took %v", elapsed)
	}
	t.Logf("40 requests from 4 clusters in %v, 0 rate limited", elapsed)
}

func TestClustersWithoutTheLimiterHit429s(t *testing.T) {
	discord := discordmock.New(discordmock.Config{GlobalLimit: 1000, BucketLimit: 5, BucketWindow: 250 * time.Millisecond})
	f := newFixture(t, discord, 1000, 10*time.Second, false)

	statuses := hammer(t, f, 4, 10, func(int, int) string { return "/api/v10/channels/1/messages" })
	if discord.RateLimited() == 0 || statuses[http.StatusTooManyRequests] == 0 {
		t.Fatalf("the control run hit no rate limit: %v", statuses)
	}
	t.Logf("without the limiter: %v", statuses)
}

func TestClustersShareTheGlobalLimit(t *testing.T) {
	discord := discordmock.New(discordmock.Config{GlobalLimit: 20, BucketLimit: 100, BucketWindow: time.Second})
	f := newFixture(t, discord, 20, 10*time.Second, true)

	started := time.Now()
	statuses := hammer(t, f, 4, 15, func(c, i int) string { return fmt.Sprintf("/api/v10/channels/%d/messages", c*100+i) })
	elapsed := time.Since(started)

	if statuses[http.StatusOK] != 60 || discord.GlobalHits.Load() != 0 {
		t.Fatalf("statuses = %v, global 429s = %d", statuses, discord.GlobalHits.Load())
	}
	if elapsed < 2*time.Second {
		t.Fatalf("60 requests at 20/s took %v", elapsed)
	}
	t.Logf("60 requests on 60 routes from 4 clusters in %v, 0 global 429", elapsed)
}

func TestWebhooksDoNotUseTheGlobalLimit(t *testing.T) {
	discord := discordmock.New(discordmock.Config{GlobalLimit: 5, BucketLimit: 100, BucketWindow: time.Second})
	f := newFixture(t, discord, 5, 50*time.Millisecond, true)

	statuses := hammer(t, f, 2, 10, func(c, i int) string { return fmt.Sprintf("/api/v10/webhooks/%d/token-%d", c, i) })
	if statuses[http.StatusOK] != 20 {
		t.Fatalf("webhook statuses = %v", statuses)
	}
}

func TestLongWaitsGetALocal429(t *testing.T) {
	discord := discordmock.New(discordmock.Config{GlobalLimit: 1000, BucketLimit: 1, BucketWindow: 3 * time.Second})
	f := newFixture(t, discord, 1000, 200*time.Millisecond, true)
	client := cluster()

	if resp := f.do(t, client, http.MethodPost, "/api/v10/channels/1/messages", token); resp.StatusCode != http.StatusOK {
		t.Fatalf("first request: %d", resp.StatusCode)
	}

	req, _ := http.NewRequestWithContext(t.Context(), http.MethodPost, f.server.URL+"/api/v10/channels/1/messages", nil)
	req.Header.Set("Authorization", token)
	resp, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var body struct {
		Message    string  `json:"message"`
		RetryAfter float64 `json:"retry_after"`
		Global     bool    `json:"global"`
	}
	_ = json.NewDecoder(resp.Body).Decode(&body)

	if resp.StatusCode != http.StatusTooManyRequests || resp.Header.Get("X-Hallmaster-Proxy") != "queue" {
		t.Fatalf("got %d %v", resp.StatusCode, resp.Header)
	}
	if body.RetryAfter < 2 || body.Global || resp.Header.Get("Retry-After") != "3" || resp.Header.Get("X-RateLimit-Scope") != "user" {
		t.Fatalf("429 body = %+v, headers = %v", body, resp.Header)
	}
	if discord.Requests.Load() != 1 {
		t.Fatalf("Discord received %d requests, the local 429 reached it", discord.Requests.Load())
	}
}

func TestInvalidTokenStopsReachingDiscord(t *testing.T) {
	discord := discordmock.New(discordmock.Config{GlobalLimit: 1000, BucketLimit: 100})
	f := newFixture(t, discord, 1000, time.Second, true)
	client := cluster()

	for range 5 {
		if resp := f.do(t, client, http.MethodGet, "/api/v10/users/@me", discordmock.InvalidToken); resp.StatusCode != http.StatusUnauthorized {
			t.Fatalf("status = %d", resp.StatusCode)
		}
	}
	if discord.Unauthorized.Load() != 1 || f.guard.Count() != 1 {
		t.Fatalf("Discord saw %d 401s, guard counted %d", discord.Unauthorized.Load(), f.guard.Count())
	}
	routes := f.proxy.Snapshot("test", time.Now(), time.Second).Routes
	if len(routes) != 1 || routes[0].Requests != 5 || routes[0].Invalid != 1 || routes[0].Blocked != 4 || routes[0].Errors != 0 {
		t.Fatalf("route stats = %+v", routes)
	}
}

func TestUnknownWebhookStopsReachingDiscord(t *testing.T) {
	discord := discordmock.New(discordmock.Config{GlobalLimit: 1000, BucketLimit: 100})
	f := newFixture(t, discord, 1000, time.Second, true)
	client := cluster()

	for range 3 {
		if resp := f.do(t, client, http.MethodPost, "/api/v10/webhooks/404/token", ""); resp.StatusCode != http.StatusNotFound {
			t.Fatalf("status = %d", resp.StatusCode)
		}
	}
	if discord.NotFound.Load() != 1 {
		t.Fatalf("Discord saw %d requests for the unknown webhook", discord.NotFound.Load())
	}
}

func TestOtherWebhook404sKeepReachingDiscord(t *testing.T) {
	discord := discordmock.New(discordmock.Config{GlobalLimit: 1000, BucketLimit: 100})
	f := newFixture(t, discord, 1000, time.Second, true)
	client := cluster()

	for range 3 {
		if resp := f.do(t, client, http.MethodPost, "/api/v10/webhooks/5/token?thread_id="+discordmock.DeletedThread, ""); resp.StatusCode != http.StatusNotFound {
			t.Fatalf("status = %d", resp.StatusCode)
		}
	}
	if resp := f.do(t, client, http.MethodPost, "/api/v10/webhooks/5/token", ""); resp.StatusCode != http.StatusOK {
		t.Fatalf("the webhook was blocked after a 404 on a deleted thread: %d", resp.StatusCode)
	}
	if discord.NotFound.Load() != 3 {
		t.Fatalf("Discord saw %d requests for the deleted thread", discord.NotFound.Load())
	}
}

func TestUnreachableDiscordAnswers502(t *testing.T) {
	f := newFixture(t, http.NotFoundHandler(), 50, time.Second, true)
	target, _ := url.Parse("http://127.0.0.1:1")
	f.proxy.upstream = target

	resp := f.do(t, cluster(), http.MethodGet, "/api/v10/users/@me", token)
	if resp.StatusCode != http.StatusBadGateway || resp.Header.Get("X-Hallmaster-Proxy") != "upstream-unreachable" {
		t.Fatalf("got %d %v", resp.StatusCode, resp.Header)
	}

	again := f.do(t, cluster(), http.MethodGet, "/api/v10/users/@me", token)
	if again.StatusCode != http.StatusBadGateway {
		t.Fatalf("second request after a failed probe got %d", again.StatusCode)
	}
}

func TestSnapshotReportsTraffic(t *testing.T) {
	discord := discordmock.New(discordmock.Config{GlobalLimit: 1000, BucketLimit: 2, BucketWindow: time.Minute})
	f := newFixture(t, discord, 1000, 50*time.Millisecond, true)
	client := cluster()
	for range 3 {
		f.do(t, client, http.MethodPost, "/api/v10/channels/7/messages", token)
	}
	f.do(t, client, http.MethodGet, "/api/v10/users/@me", discordmock.InvalidToken)

	s := f.proxy.Snapshot("test", time.Now().Add(-time.Minute), time.Second)
	if s.Requests != 4 || s.Statuses["2xx"] != 2 || s.Statuses["4xx"] != 2 || s.RateLimited.Local != 1 {
		t.Fatalf("snapshot counters = %+v", s)
	}
	if s.Invalid.Window != 1 || s.Invalid.Limit != 10000 || s.Invalid.Level != "normal" {
		t.Fatalf("invalid = %+v", s.Invalid)
	}
	if len(s.Buckets.Saturated) != 1 || s.Buckets.Saturated[0].Route != "POST /channels/{channels}/messages" || s.Buckets.Saturated[0].Major != "7" {
		t.Fatalf("saturated = %+v", s.Buckets.Saturated)
	}
	if len(s.Routes) != 2 || s.Routes[0].Requests != 3 || s.Routes[0].RateLimited != 1 {
		t.Fatalf("routes = %+v", s.Routes)
	}
}
