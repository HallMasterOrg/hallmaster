package ratelimit

import (
	"net/http"
	"strconv"
	"time"
)

const (
	headerLimit      = "X-Ratelimit-Limit"
	headerRemaining  = "X-Ratelimit-Remaining"
	headerResetAfter = "X-Ratelimit-Reset-After"
	headerBucket     = "X-Ratelimit-Bucket"
	headerGlobal     = "X-Ratelimit-Global"
	headerScope      = "X-Ratelimit-Scope"
	headerRetryAfter = "Retry-After"
)

type Scope uint8

const (
	ScopeUser Scope = iota
	ScopeGlobal
	ScopeShared
)

type Feedback struct {
	Status     int
	Limit      int
	Remaining  int
	ResetAfter time.Duration
	RetryAfter time.Duration
	Bucket     string
	Scope      Scope
	HasLimit   bool
}

func ReadFeedback(status int, h http.Header) Feedback {
	f := Feedback{Status: status}

	limit, limitErr := strconv.Atoi(first(h, headerLimit))
	remaining, remainingErr := strconv.Atoi(first(h, headerRemaining))
	resetAfter, resetErr := seconds(first(h, headerResetAfter))
	if limitErr == nil && remainingErr == nil && resetErr == nil {
		f.HasLimit = true
		f.Limit = limit
		f.Remaining = remaining
		f.ResetAfter = resetAfter
	}
	f.Bucket = first(h, headerBucket)

	switch first(h, headerScope) {
	case "global":
		f.Scope = ScopeGlobal
	case "shared":
		f.Scope = ScopeShared
	}
	if first(h, headerGlobal) == "true" {
		f.Scope = ScopeGlobal
	}

	if status == http.StatusTooManyRequests {
		f.RetryAfter = f.ResetAfter
		if retry, err := seconds(first(h, headerRetryAfter)); err == nil && (f.Scope != ScopeUser || f.RetryAfter == 0) {
			f.RetryAfter = retry
		}
		if f.RetryAfter <= 0 {
			f.RetryAfter = time.Second
		}
	}
	return f
}

func (f Feedback) RateLimited() bool {
	return f.Status == http.StatusTooManyRequests
}

func first(h http.Header, key string) string {
	if values := h[key]; len(values) > 0 {
		return values[0]
	}
	return ""
}

func seconds(value string) (time.Duration, error) {
	parsed, err := strconv.ParseFloat(value, 64)
	if err != nil {
		return 0, err
	}
	return time.Duration(parsed * float64(time.Second)), nil
}
