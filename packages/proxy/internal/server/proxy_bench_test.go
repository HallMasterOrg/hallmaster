package server

import (
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
	"time"
)

func benchmarkUpstream() http.Handler {
	body := []byte(`{"id": "1", "content": "hello"}`)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h["Content-Type"] = []string{"application/json"}
		h["X-Ratelimit-Bucket"] = []string{"abcdef0123456789"}
		h["X-Ratelimit-Limit"] = []string{"1000000000"}
		h["X-Ratelimit-Remaining"] = []string{"999999999"}
		h["X-Ratelimit-Reset-After"] = []string{"3600.000"}
		_, _ = w.Write(body)
	})
}

func benchmarkModes() []struct {
	name    string
	limited bool
} {
	return []struct {
		name    string
		limited bool
	}{{"passthrough", false}, {"ratelimited", true}}
}

func BenchmarkProxyRoundTrip(b *testing.B) {
	for _, mode := range benchmarkModes() {
		b.Run(mode.name, func(b *testing.B) {
			f := newFixture(b, benchmarkUpstream(), 1<<16, time.Second, mode.limited)
			client := cluster()
			req, _ := http.NewRequestWithContext(b.Context(), http.MethodPost, f.server.URL+"/api/v10/channels/111111111111111111/messages", nil)
			req.Header.Set("Authorization", token)

			b.ReportAllocs()
			for b.Loop() {
				resp, err := client.Do(req)
				if err != nil {
					b.Fatal(err)
				}
				_, _ = io.Copy(io.Discard, resp.Body)
				resp.Body.Close()
			}
		})
	}
}

func BenchmarkProxyHandler(b *testing.B) {
	for _, mode := range benchmarkModes() {
		b.Run(mode.name, func(b *testing.B) {
			f := newFixture(b, benchmarkUpstream(), 1<<16, time.Second, mode.limited)
			req := httptest.NewRequestWithContext(b.Context(), http.MethodPost, "/api/v10/channels/111111111111111111/messages", nil)
			req.Header.Set("Authorization", token)

			var latencies []time.Duration
			b.ReportAllocs()
			for b.Loop() {
				w := httptest.NewRecorder()
				r := req.Clone(req.Context())
				start := time.Now()
				f.proxy.ServeHTTP(w, r)
				latencies = append(latencies, time.Since(start))
			}
			slices.Sort(latencies)
			b.ReportMetric(float64(latencies[len(latencies)/2].Microseconds()), "p50-µs")
			b.ReportMetric(float64(latencies[len(latencies)*99/100].Microseconds()), "p99-µs")
		})
	}
}
