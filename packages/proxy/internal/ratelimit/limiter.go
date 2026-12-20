package ratelimit

import (
	"context"
	"errors"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/hallmasterorg/hallmaster/packages/proxy/internal/route"
)

var ErrWaitTooLong = errors.New("rate limit wait exceeds the maximum")

type Config struct {
	GlobalLimit int
	MaxWait     time.Duration
	IdleTTL     time.Duration
}

type Limiter struct {
	maxWait     int64
	idleTTL     int64
	globalLimit atomic.Int64
	clock       func() int64

	globals sync.Map
	buckets sync.Map
	aliases sync.Map
}

type Ticket struct {
	Waited     time.Duration
	RetryAfter time.Duration
	Global     bool

	limiter *Limiter
	bucket  *bucket
	global  *global
	route   uint64
}

type Bucket struct {
	Route   uint64
	Major   string
	Waiters int
	Limit   int
	ResetIn time.Duration
}

func New(cfg Config, clock func() int64) *Limiter {
	l := &Limiter{
		maxWait: int64(cfg.MaxWait),
		idleTTL: int64(cfg.IdleTTL),
		clock:   clock,
	}
	l.SetGlobalLimit(cfg.GlobalLimit)
	return l
}

func Monotonic() func() int64 {
	start := time.Now()
	return func() int64 {
		return int64(time.Since(start))
	}
}

func (l *Limiter) SetGlobalLimit(limit int) {
	l.globalLimit.Store(int64(max(limit, 1)))
}

func (l *Limiter) GlobalLimit() int {
	return int(l.globalLimit.Load())
}

func (l *Limiter) Acquire(ctx context.Context, token uint64, r *route.Route) (Ticket, error) {
	t := Ticket{limiter: l, route: r.ID}
	if r.Kind == route.Interaction {
		return t, nil
	}

	now := l.clock()
	t.bucket = l.bucket(token, r, now)
	got := t.bucket.acquire(ctx, l.clock, l.maxWait)
	t.Waited = time.Duration(got.waited)
	if got.err != nil {
		t.RetryAfter = time.Duration(got.retryAfter)
		t.bucket = nil
		return t, got.err
	}

	if token == 0 || r.Kind != route.Bot {
		return t, nil
	}

	t.global = l.global(token, now)
	wait, ok := t.global.reserve(l.clock(), int(l.globalLimit.Load()), l.maxWait-got.waited)
	if !ok {
		t.release()
		t.RetryAfter = time.Duration(wait)
		t.Global = true
		return t, ErrWaitTooLong
	}
	if wait > 0 {
		if err := sleep(ctx, nil, wait); err != nil {
			t.release()
			return t, err
		}
		t.Waited += time.Duration(wait)
	}
	return t, nil
}

func (t *Ticket) Complete(f *Feedback) {
	l := t.limiter
	if l == nil {
		return
	}
	now := l.clock()

	if f.RateLimited() && f.Scope == ScopeGlobal && t.global != nil {
		t.global.block(now + int64(f.RetryAfter))
	}
	if t.bucket != nil {
		t.bucket.complete(now, f)
		if f.Bucket != "" {
			l.learn(t.route, f.Bucket)
		}
	}
	t.limiter = nil
}

func (t *Ticket) release() {
	if t.bucket != nil {
		t.bucket.complete(t.limiter.clock(), &Feedback{})
	}
	t.limiter = nil
}

func (l *Limiter) learn(routeID uint64, bucketHash string) {
	if _, ok := l.aliases.Load(routeID); ok {
		return
	}
	l.aliases.LoadOrStore(routeID, route.HashString(bucketHash))
}

func (l *Limiter) bucket(token uint64, r *route.Route, now int64) *bucket {
	base := r.ID
	if alias, ok := l.aliases.Load(r.ID); ok {
		base = alias.(uint64)
	}
	key := route.Combine(token, base, r.Major)

	if existing, ok := l.buckets.Load(key); ok {
		b := existing.(*bucket)
		b.lastUsed.Store(now)
		return b
	}
	if base != r.ID {
		provisional := route.Combine(token, r.ID, r.Major)
		if existing, ok := l.buckets.Load(provisional); ok {
			actual, _ := l.buckets.LoadOrStore(key, existing)
			l.buckets.CompareAndDelete(provisional, existing)
			b := actual.(*bucket)
			b.lastUsed.Store(now)
			return b
		}
	}
	created := &bucket{route: r.ID, major: strings.Clone(r.MajorValue())}
	created.lastUsed.Store(now)
	actual, _ := l.buckets.LoadOrStore(key, created)
	return actual.(*bucket)
}

func (l *Limiter) global(token uint64, now int64) *global {
	if existing, ok := l.globals.Load(token); ok {
		g := existing.(*global)
		g.lastUsed.Store(now)
		return g
	}
	created := &global{}
	created.lastUsed.Store(now)
	actual, _ := l.globals.LoadOrStore(token, created)
	return actual.(*global)
}

func (l *Limiter) Sweep() int {
	cutoff := l.clock() - l.idleTTL
	swept := 0
	l.buckets.Range(func(key, value any) bool {
		b := value.(*bucket)
		if b.lastUsed.Load() < cutoff && b.idle() {
			l.buckets.Delete(key)
			swept++
		}
		return true
	})
	l.globals.Range(func(key, value any) bool {
		if value.(*global).lastUsed.Load() < cutoff {
			l.globals.Delete(key)
		}
		return true
	})
	return swept
}

func (l *Limiter) Buckets() int {
	count := 0
	l.buckets.Range(func(_, _ any) bool {
		count++
		return true
	})
	return count
}

func (l *Limiter) Saturated(limit int) []Bucket {
	now := l.clock()
	var saturated []Bucket
	l.buckets.Range(func(_, value any) bool {
		b := value.(*bucket)
		if busy, waiters, bucketLimit, resetIn := b.saturated(now); busy {
			saturated = append(saturated, Bucket{
				Route:   b.route,
				Major:   b.major,
				Waiters: waiters,
				Limit:   bucketLimit,
				ResetIn: time.Duration(resetIn),
			})
		}
		return true
	})
	slices.SortFunc(saturated, func(a, b Bucket) int {
		if a.Waiters != b.Waiters {
			return b.Waiters - a.Waiters
		}
		return int(b.ResetIn - a.ResetIn)
	})
	if len(saturated) > limit {
		saturated = saturated[:limit]
	}
	return saturated
}
