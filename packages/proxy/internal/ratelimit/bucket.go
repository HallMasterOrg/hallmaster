package ratelimit

import (
	"context"
	"sync"
	"sync/atomic"
	"time"
)

type bucket struct {
	route    uint64
	major    string
	lastUsed atomic.Int64

	mu        sync.Mutex
	known     bool
	unlimited bool
	limit     int
	remaining int
	resetAt   int64
	window    int64
	inflight  int
	waiters   int
	wake      chan struct{}
}

type acquisition struct {
	waited     int64
	retryAfter int64
	err        error
}

func (b *bucket) acquire(ctx context.Context, clock func() int64, maxWait int64) acquisition {
	start := clock()
	for {
		b.mu.Lock()
		now := clock()
		wait, ready := b.take(now)
		if ready {
			b.mu.Unlock()
			return acquisition{waited: now - start}
		}

		budget := maxWait - (now - start)
		if wait > budget || budget <= 0 {
			b.mu.Unlock()
			return acquisition{waited: now - start, retryAfter: max(wait, int64(time.Second)/10), err: ErrWaitTooLong}
		}
		if wait < 0 {
			wait = budget
		}

		if b.wake == nil {
			b.wake = make(chan struct{})
		}
		wake := b.wake
		b.waiters++
		b.mu.Unlock()

		err := sleep(ctx, wake, wait)

		b.mu.Lock()
		b.waiters--
		b.mu.Unlock()
		if err != nil {
			return acquisition{waited: clock() - start, err: err}
		}
	}
}

func (b *bucket) take(now int64) (int64, bool) {
	switch {
	case b.unlimited:
		b.inflight++
		return 0, true
	case !b.known && b.inflight == 0:
		b.inflight++
		return 0, true
	case !b.known:
		return -1, false
	}

	if now >= b.resetAt {
		b.remaining = b.limit
		b.resetAt = now + b.window
	}
	if b.remaining > 0 {
		b.remaining--
		b.inflight++
		return 0, true
	}
	return b.resetAt - now, false
}

func (b *bucket) complete(now int64, f *Feedback) {
	b.mu.Lock()
	defer b.mu.Unlock()

	b.inflight--
	switch {
	case f.HasLimit:
		reset := now + int64(f.ResetAfter)
		remaining := max(f.Remaining-b.inflight, 0)
		if b.known && !b.unlimited && reset <= b.resetAt+max(b.window, int64(f.ResetAfter))/2 {
			remaining = min(remaining, b.remaining)
		}
		b.known = true
		b.unlimited = false
		b.limit = f.Limit
		b.remaining = remaining
		b.resetAt = max(b.resetAt, reset)
		b.window = max(b.window, int64(f.ResetAfter))
	case !b.known && f.Status > 0 && f.Status < 500 && !f.RateLimited():
		b.known = true
		b.unlimited = true
	}

	if f.RateLimited() && f.Scope == ScopeUser {
		b.known = true
		b.unlimited = false
		b.limit = max(b.limit, 1)
		b.remaining = 0
		b.resetAt = max(b.resetAt, now+int64(f.RetryAfter))
		b.window = max(b.window, int64(f.RetryAfter))
	}

	if b.wake != nil {
		close(b.wake)
		b.wake = nil
	}
}

func (b *bucket) saturated(now int64) (bool, int, int, int64) {
	b.mu.Lock()
	defer b.mu.Unlock()
	busy := b.waiters > 0 || (b.known && !b.unlimited && b.remaining == 0 && b.resetAt > now)
	return busy, b.waiters, b.limit, max(b.resetAt-now, 0)
}

func (b *bucket) idle() bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.inflight == 0 && b.waiters == 0
}

func sleep(ctx context.Context, wake <-chan struct{}, wait int64) error {
	timer := time.NewTimer(time.Duration(wait))
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-wake:
		return nil
	case <-timer.C:
		return nil
	}
}
