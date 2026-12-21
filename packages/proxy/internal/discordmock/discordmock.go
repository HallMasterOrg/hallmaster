package discordmock

import (
	"crypto/sha1"
	"encoding/hex"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const (
	InvalidToken  = "Bot invalid"
	DeletedThread = "404"
)

type Config struct {
	GlobalLimit  int
	BucketLimit  int
	BucketWindow time.Duration
	Latency      time.Duration
}

type window struct {
	resetAt time.Time
	count   int
}

type Server struct {
	cfg Config

	Requests     atomic.Int64
	GlobalHits   atomic.Int64
	UserHits     atomic.Int64
	Unauthorized atomic.Int64
	NotFound     atomic.Int64

	mu      sync.Mutex
	globals map[string]*window
	buckets map[string]*window
}

func New(cfg Config) *Server {
	return &Server{
		cfg:     cfg,
		globals: map[string]*window{},
		buckets: map[string]*window{},
	}
}

func (s *Server) RateLimited() int64 {
	return s.GlobalHits.Load() + s.UserHits.Load()
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	s.Requests.Add(1)
	_, _ = io.Copy(io.Discard, r.Body)
	if s.cfg.Latency > 0 {
		time.Sleep(s.cfg.Latency)
	}

	token := r.Header.Get("Authorization")
	path := strings.TrimPrefix(r.URL.Path, "/api/v10")
	webhook := strings.HasPrefix(path, "/webhooks/") && strings.Count(path, "/") >= 3
	interaction := strings.HasPrefix(path, "/interactions/")

	switch {
	case token == InvalidToken:
		s.Unauthorized.Add(1)
		writeJSON(w, http.StatusUnauthorized, `{"message": "401: Unauthorized", "code": 0}`)
		return
	case strings.HasPrefix(path, "/webhooks/404/"):
		s.NotFound.Add(1)
		writeJSON(w, http.StatusNotFound, `{"message": "Unknown Webhook", "code": 10015}`)
		return
	case webhook && r.URL.Query().Get("thread_id") == DeletedThread:
		s.NotFound.Add(1)
		writeJSON(w, http.StatusNotFound, `{"message": "Unknown Channel", "code": 10003}`)
		return
	case interaction:
		w.WriteHeader(http.StatusNoContent)
		return
	}

	now := time.Now()
	s.mu.Lock()
	if token != "" && !webhook && s.cfg.GlobalLimit > 0 {
		global := take(s.globals, token, now, time.Second)
		if global.count > s.cfg.GlobalLimit {
			retry := global.resetAt.Sub(now)
			s.mu.Unlock()
			s.GlobalHits.Add(1)
			h := w.Header()
			h.Set("Retry-After", strconv.Itoa(int(retry.Seconds())+1))
			h.Set("X-RateLimit-Global", "true")
			h.Set("X-RateLimit-Scope", "global")
			writeJSON(w, http.StatusTooManyRequests, `{"message": "You are being rate limited.", "retry_after": `+seconds(retry)+`, "global": true}`)
			return
		}
	}

	limit := max(s.cfg.BucketLimit, 1)
	bucketWindow := s.cfg.BucketWindow
	if bucketWindow <= 0 {
		bucketWindow = time.Second
	}
	bucket := take(s.buckets, token+" "+r.Method+" "+path, now, bucketWindow)
	remaining := limit - bucket.count
	resetAfter := bucket.resetAt.Sub(now)
	s.mu.Unlock()

	h := w.Header()
	h.Set("X-RateLimit-Bucket", bucketHash(r.Method, path))
	h.Set("X-RateLimit-Limit", strconv.Itoa(limit))
	h.Set("X-RateLimit-Remaining", strconv.Itoa(max(remaining, 0)))
	h.Set("X-RateLimit-Reset-After", seconds(resetAfter))
	if remaining < 0 {
		s.UserHits.Add(1)
		h.Set("Retry-After", strconv.Itoa(int(resetAfter.Seconds())+1))
		h.Set("X-RateLimit-Scope", "user")
		writeJSON(w, http.StatusTooManyRequests, `{"message": "You are being rate limited.", "retry_after": `+seconds(resetAfter)+`, "global": false}`)
		return
	}
	writeJSON(w, http.StatusOK, `{"id": "1", "path": "`+r.URL.Path+`"}`)
}

func take(windows map[string]*window, key string, now time.Time, length time.Duration) *window {
	w, ok := windows[key]
	if !ok || !now.Before(w.resetAt) {
		w = &window{resetAt: now.Add(length)}
		windows[key] = w
	}
	w.count++
	return w
}

func bucketHash(method, path string) string {
	sum := sha1.Sum([]byte(method + " " + path))
	return hex.EncodeToString(sum[:8])
}

func seconds(d time.Duration) string {
	return strconv.FormatFloat(d.Seconds(), 'f', 3, 64)
}

func writeJSON(w http.ResponseWriter, status int, body string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_, _ = io.WriteString(w, body)
}
