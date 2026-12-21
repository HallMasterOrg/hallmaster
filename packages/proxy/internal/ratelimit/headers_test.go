package ratelimit

import (
	"net/http"
	"testing"
	"time"
)

func header(pairs ...string) http.Header {
	h := http.Header{}
	for i := 0; i < len(pairs); i += 2 {
		h.Set(pairs[i], pairs[i+1])
	}
	return h
}

func TestReadFeedback(t *testing.T) {
	tests := []struct {
		name   string
		status int
		header http.Header
		want   Feedback
	}{
		{
			name:   "bucket headers",
			status: http.StatusOK,
			header: header("X-RateLimit-Limit", "5", "X-RateLimit-Remaining", "3", "X-RateLimit-Reset-After", "1.250", "X-RateLimit-Bucket", "abcd"),
			want:   Feedback{Status: 200, HasLimit: true, Limit: 5, Remaining: 3, ResetAfter: 1250 * time.Millisecond, Bucket: "abcd"},
		},
		{
			name:   "no headers",
			status: http.StatusNoContent,
			header: header(),
			want:   Feedback{Status: 204},
		},
		{
			name:   "user 429 prefers the precise reset",
			status: http.StatusTooManyRequests,
			header: header("X-RateLimit-Limit", "1", "X-RateLimit-Remaining", "0", "X-RateLimit-Reset-After", "0.4", "Retry-After", "1", "X-RateLimit-Scope", "user"),
			want:   Feedback{Status: 429, HasLimit: true, Limit: 1, ResetAfter: 400 * time.Millisecond, RetryAfter: 400 * time.Millisecond, Scope: ScopeUser},
		},
		{
			name:   "global 429 uses Retry-After",
			status: http.StatusTooManyRequests,
			header: header("Retry-After", "2", "X-RateLimit-Global", "true", "X-RateLimit-Scope", "global"),
			want:   Feedback{Status: 429, RetryAfter: 2 * time.Second, Scope: ScopeGlobal},
		},
		{
			name:   "shared 429 uses Retry-After over a wrong reset",
			status: http.StatusTooManyRequests,
			header: header("X-RateLimit-Limit", "1", "X-RateLimit-Remaining", "0", "X-RateLimit-Reset-After", "60", "Retry-After", "3", "X-RateLimit-Scope", "shared"),
			want:   Feedback{Status: 429, HasLimit: true, Limit: 1, ResetAfter: time.Minute, RetryAfter: 3 * time.Second, Scope: ScopeShared},
		},
		{
			name:   "429 without any hint waits a second",
			status: http.StatusTooManyRequests,
			header: header(),
			want:   Feedback{Status: 429, RetryAfter: time.Second},
		},
		{
			name:   "malformed headers are ignored",
			status: http.StatusOK,
			header: header("X-RateLimit-Limit", "five", "X-RateLimit-Remaining", "3", "X-RateLimit-Reset-After", "1"),
			want:   Feedback{Status: 200},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := ReadFeedback(tt.status, tt.header); got != tt.want {
				t.Errorf("got %+v\nwant %+v", got, tt.want)
			}
		})
	}
}

func TestReadFeedbackDoesNotAllocate(t *testing.T) {
	h := header("X-RateLimit-Limit", "5", "X-RateLimit-Remaining", "3", "X-RateLimit-Reset-After", "1.250", "X-RateLimit-Bucket", "abcd")
	allocs := testing.AllocsPerRun(1000, func() {
		_ = ReadFeedback(http.StatusOK, h)
	})
	if allocs != 0 {
		t.Errorf("ReadFeedback allocates %v times", allocs)
	}
}
