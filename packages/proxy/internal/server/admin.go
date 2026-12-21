package server

import (
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"time"

	"github.com/hallmasterorg/hallmaster/packages/proxy/internal/stats"
)

const (
	topRoutes      = 25
	topBuckets     = 25
	maxGlobalLimit = 100_000
)

type Snapshot struct {
	Version       string                  `json:"version"`
	StartedAt     time.Time               `json:"startedAt"`
	UptimeSeconds float64                 `json:"uptimeSeconds"`
	GlobalLimit   int                     `json:"globalLimit"`
	MaxWaitMs     float64                 `json:"maxWaitMs"`
	Requests      int64                   `json:"requests"`
	InFlight      int64                   `json:"inFlight"`
	Waiting       int64                   `json:"waiting"`
	Statuses      map[string]int64        `json:"statuses"`
	UpstreamError int64                   `json:"upstreamErrors"`
	RateLimited   RateLimitedSnapshot     `json:"rateLimited"`
	Rejected      int64                   `json:"rejected"`
	Invalid       InvalidSnapshot         `json:"invalid"`
	Queue         stats.HistogramSnapshot `json:"queue"`
	Upstream      stats.HistogramSnapshot `json:"upstream"`
	Buckets       BucketsSnapshot         `json:"buckets"`
	Routes        []stats.RouteSnapshot   `json:"routes"`
}

type RateLimitedSnapshot struct {
	User   int64 `json:"user"`
	Global int64 `json:"global"`
	Shared int64 `json:"shared"`
	Local  int64 `json:"local"`
}

type InvalidSnapshot struct {
	Window        int    `json:"window"`
	Limit         int    `json:"limit"`
	WindowSeconds int    `json:"windowSeconds"`
	Level         string `json:"level"`
	Total         int64  `json:"total"`
}

type BucketsSnapshot struct {
	Tracked   int              `json:"tracked"`
	Saturated []BucketSnapshot `json:"saturated"`
}

type BucketSnapshot struct {
	Route     string  `json:"route"`
	Major     string  `json:"major"`
	Waiters   int     `json:"waiters"`
	Limit     int     `json:"limit"`
	ResetInMs float64 `json:"resetInMs"`
}

type AdminOptions struct {
	Token          string
	Snapshot       func() Snapshot
	Ready          func() bool
	SetGlobalLimit func(int)
}

type Admin struct {
	token          string
	snapshot       func() Snapshot
	ready          func() bool
	setGlobalLimit func(int)
}

type globalLimitBody struct {
	GlobalLimit int `json:"globalLimit"`
}

func NewAdmin(o AdminOptions) *Admin {
	return &Admin{token: o.Token, snapshot: o.Snapshot, ready: o.Ready, setGlobalLimit: o.SetGlobalLimit}
}

func (a *Admin) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", a.health)
	mux.HandleFunc("GET /stats", a.authorized(a.stats))
	mux.HandleFunc("GET /metrics", a.authorized(a.metrics))
	mux.HandleFunc("PUT /global-limit", a.authorized(a.globalLimit))
	return mux
}

func (a *Admin) health(w http.ResponseWriter, _ *http.Request) {
	if !a.ready() {
		http.Error(w, "draining", http.StatusServiceUnavailable)
		return
	}
	_, _ = io.WriteString(w, "ok")
}

func (a *Admin) authorized(next http.HandlerFunc) http.HandlerFunc {
	expected := []byte("Bearer " + a.token)
	return func(w http.ResponseWriter, r *http.Request) {
		if a.token == "" || subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), expected) != 1 {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		next(w, r)
	}
}

func (a *Admin) stats(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(a.snapshot())
}

func (a *Admin) globalLimit(w http.ResponseWriter, r *http.Request) {
	var body globalLimitBody
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<10)).Decode(&body); err != nil || body.GlobalLimit < 1 || body.GlobalLimit > maxGlobalLimit {
		http.Error(w, fmt.Sprintf("globalLimit must be between 1 and %d", maxGlobalLimit), http.StatusBadRequest)
		return
	}
	a.setGlobalLimit(body.GlobalLimit)
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(body)
}

func (a *Admin) metrics(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "text/plain; version=0.0.4")
	s := a.snapshot()

	counter(w, "requests_total", "Requests received from the bots.", s.Requests)
	fmt.Fprintf(w, "# HELP hallmaster_proxy_responses_total Responses sent to the bots by status class.\n# TYPE hallmaster_proxy_responses_total counter\n")
	for _, class := range []string{"1xx", "2xx", "3xx", "4xx", "5xx"} {
		fmt.Fprintf(w, "hallmaster_proxy_responses_total{class=%q} %d\n", class, s.Statuses[class])
	}
	fmt.Fprintf(w, "# HELP hallmaster_proxy_rate_limited_total 429 responses by origin.\n# TYPE hallmaster_proxy_rate_limited_total counter\n")
	for _, origin := range []struct {
		name  string
		value int64
	}{{"user", s.RateLimited.User}, {"global", s.RateLimited.Global}, {"shared", s.RateLimited.Shared}, {"proxy", s.RateLimited.Local}} {
		fmt.Fprintf(w, "hallmaster_proxy_rate_limited_total{origin=%q} %d\n", origin.name, origin.value)
	}
	counter(w, "rejected_total", "Requests answered by the proxy to protect the token or the IP.", s.Rejected)
	counter(w, "upstream_errors_total", "Requests that could not reach Discord.", s.UpstreamError)
	counter(w, "invalid_requests_total", "401, 403 and non-shared 429 responses from Discord.", s.Invalid.Total)
	gauge(w, "invalid_requests_window", "Invalid requests in the last 10 minutes.", int64(s.Invalid.Window))
	gauge(w, "invalid_requests_limit", "Invalid requests allowed in 10 minutes before Cloudflare bans the IP.", int64(s.Invalid.Limit))
	gauge(w, "in_flight", "Requests being handled.", s.InFlight)
	gauge(w, "waiting", "Requests waiting for a rate limit.", s.Waiting)
	gauge(w, "buckets", "Rate limit buckets tracked.", int64(s.Buckets.Tracked))
	gauge(w, "global_limit", "Requests per second allowed per token.", int64(s.GlobalLimit))
	histogram(w, "queue_wait_seconds", "Time spent waiting for a rate limit.", s.Queue)
	histogram(w, "upstream_latency_seconds", "Time until Discord answered.", s.Upstream)
}

func counter(w io.Writer, name, help string, value int64) {
	fmt.Fprintf(w, "# HELP hallmaster_proxy_%s %s\n# TYPE hallmaster_proxy_%s counter\nhallmaster_proxy_%s %d\n", name, help, name, name, value)
}

func gauge(w io.Writer, name, help string, value int64) {
	fmt.Fprintf(w, "# HELP hallmaster_proxy_%s %s\n# TYPE hallmaster_proxy_%s gauge\nhallmaster_proxy_%s %d\n", name, help, name, name, value)
}

func histogram(w io.Writer, name, help string, h stats.HistogramSnapshot) {
	fmt.Fprintf(w, "# HELP hallmaster_proxy_%s %s\n# TYPE hallmaster_proxy_%s histogram\n", name, help, name)
	var cumulative int64
	for i, bound := range h.Bounds {
		cumulative += h.Counts[i]
		fmt.Fprintf(w, "hallmaster_proxy_%s_bucket{le=\"%g\"} %d\n", name, bound/1000, cumulative)
	}
	cumulative += h.Counts[len(h.Counts)-1]
	fmt.Fprintf(w, "hallmaster_proxy_%s_bucket{le=\"+Inf\"} %d\n", name, cumulative)
	fmt.Fprintf(w, "hallmaster_proxy_%s_sum %g\nhallmaster_proxy_%s_count %d\n", name, h.SumMs/1000, name, cumulative)
}
