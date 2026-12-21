package ratelimit

import (
	"context"
	"errors"
	"net/http"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/hallmasterorg/hallmaster/packages/proxy/internal/route"
)

var now = time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)

func newLimiter(globalLimit int, maxWait time.Duration) *Limiter {
	return New(Config{GlobalLimit: globalLimit, MaxWait: maxWait, IdleTTL: time.Minute}, Monotonic())
}

func parse(method, path string) *route.Route {
	r := route.Parse(method, path, now)
	return &r
}

func limited(limit, remaining int, resetAfter time.Duration) *Feedback {
	return &Feedback{Status: http.StatusOK, HasLimit: true, Limit: limit, Remaining: remaining, ResetAfter: resetAfter}
}

func acquire(t *testing.T, l *Limiter, token uint64, r *route.Route) *Ticket {
	t.Helper()
	ticket, err := l.Acquire(context.Background(), token, r)
	if err != nil {
		t.Errorf("acquire: %v", err)
	}
	return &ticket
}

func TestGlobalReserveNeverExceedsTheLimitInASecond(t *testing.T) {
	var g global
	second := int64(time.Second)
	for i := range 10 {
		if wait, ok := g.reserve(0, 10, second); !ok || wait != 0 {
			t.Fatalf("request %d waited %v (ok=%v), want an immediate burst of 10", i, time.Duration(wait), ok)
		}
	}
	wait, ok := g.reserve(int64(300*time.Millisecond), 10, second)
	if !ok || wait != globalWindow-int64(300*time.Millisecond) {
		t.Fatalf("11th request waits %v, want the rest of the window", time.Duration(wait))
	}
	if wait, ok := g.reserve(int64(5*time.Second), 10, second); !ok || wait != 0 {
		t.Fatalf("request long after waits %v", time.Duration(wait))
	}
}

func TestGlobalReserveSlidesWithTheRequests(t *testing.T) {
	var g global
	limit, second := 4, int64(time.Second)
	var departures []int64
	for i := range 40 {
		now := int64(i) * int64(37*time.Millisecond)
		wait, ok := g.reserve(now, limit, 10*second)
		if !ok {
			t.Fatalf("request %d refused", i)
		}
		departures = append(departures, now+wait)
	}
	for i := limit; i < len(departures); i++ {
		if gap := departures[i] - departures[i-limit]; gap < second {
			t.Fatalf("requests %d and %d left %v apart, %d requests in less than a second", i-limit, i, time.Duration(gap), limit+1)
		}
	}
}

func TestGlobalReserveRefusesWaitsOverTheMaximum(t *testing.T) {
	var g global
	g.reserve(0, 2, int64(time.Second))
	g.reserve(0, 2, int64(time.Second))
	if _, ok := g.reserve(0, 2, int64(100*time.Millisecond)); ok {
		t.Fatal("a request over the maximum wait was accepted")
	}
	if wait, ok := g.reserve(0, 2, int64(2*time.Second)); !ok || wait != globalWindow {
		t.Fatalf("a refused request took a slot: next waits %v", time.Duration(wait))
	}
}

func TestGlobalBlockHoldsEveryRequest(t *testing.T) {
	var g global
	g.block(int64(2 * time.Second))
	g.block(int64(time.Second))
	wait, ok := g.reserve(0, 50, int64(5*time.Second))
	if !ok || time.Duration(wait) != 2*time.Second {
		t.Fatalf("blocked request waits %v, want 2s", time.Duration(wait))
	}
}

func TestUnknownBucketLetsOneProbeThrough(t *testing.T) {
	l := newLimiter(1000, time.Second)
	r := parse("POST", "/api/v10/channels/1/messages")
	probe := acquire(t, l, 1, r)

	started := time.Now()
	done := make(chan *Ticket)
	go func() { done <- acquire(t, l, 1, r) }()

	select {
	case <-done:
		t.Fatal("a second request went through before the bucket was known")
	case <-time.After(50 * time.Millisecond):
	}
	probe.Complete(limited(5, 4, time.Second))
	second := <-done
	if waited := time.Since(started); waited < 50*time.Millisecond {
		t.Fatalf("second request waited %v", waited)
	}
	second.Complete(limited(5, 3, time.Second))
}

func TestBucketWaitsForTheReset(t *testing.T) {
	l := newLimiter(1000, time.Second)
	r := parse("POST", "/api/v10/channels/1/messages")
	first := acquire(t, l, 1, r)
	first.Complete(limited(2, 1, 200*time.Millisecond))

	second := acquire(t, l, 1, r)
	if second.Waited > 10*time.Millisecond {
		t.Fatalf("second request waited %v with one request left", second.Waited)
	}
	second.Complete(limited(2, 0, 200*time.Millisecond))

	third := acquire(t, l, 1, r)
	if third.Waited < 150*time.Millisecond {
		t.Fatalf("third request waited %v, want the 200ms reset", third.Waited)
	}
	third.Complete(limited(2, 1, time.Second))
}

func TestBucketsAreSeparatedByTokenAndMajor(t *testing.T) {
	l := newLimiter(1000, 50*time.Millisecond)
	r := parse("POST", "/api/v10/channels/1/messages")
	ticket := acquire(t, l, 1, r)
	ticket.Complete(limited(1, 0, time.Minute))

	other := acquire(t, l, 1, parse("POST", "/api/v10/channels/2/messages"))
	other.Complete(limited(1, 0, time.Minute))
	otherToken := acquire(t, l, 2, r)
	otherToken.Complete(limited(1, 0, time.Minute))

	if _, err := l.Acquire(context.Background(), 1, r); !errors.Is(err, ErrWaitTooLong) {
		t.Fatalf("exhausted bucket returned %v", err)
	}
}

func TestWaitOverTheMaximumIsRefused(t *testing.T) {
	l := newLimiter(1000, 100*time.Millisecond)
	r := parse("GET", "/api/v10/guilds/1/members")
	acquire(t, l, 1, r).Complete(limited(1, 0, 3*time.Second))

	ticket, err := l.Acquire(context.Background(), 1, r)
	if !errors.Is(err, ErrWaitTooLong) {
		t.Fatalf("err = %v, want ErrWaitTooLong", err)
	}
	if ticket.RetryAfter < 2*time.Second || ticket.Global {
		t.Fatalf("retry after %v (global=%v), want about 3s on the route", ticket.RetryAfter, ticket.Global)
	}
}

func TestUserRateLimitBlocksTheBucket(t *testing.T) {
	l := newLimiter(1000, 50*time.Millisecond)
	r := parse("PUT", "/api/v10/channels/1/messages/2/reactions/x/@me")
	ticket := acquire(t, l, 1, r)
	ticket.Complete(&Feedback{Status: http.StatusTooManyRequests, Scope: ScopeUser, RetryAfter: time.Second})

	if _, err := l.Acquire(context.Background(), 1, r); !errors.Is(err, ErrWaitTooLong) {
		t.Fatalf("bucket after a 429 returned %v", err)
	}
}

func TestSharedRateLimitLeavesTheBucketAlone(t *testing.T) {
	l := newLimiter(1000, 50*time.Millisecond)
	r := parse("PUT", "/api/v10/channels/1/messages/2/reactions/x/@me")
	ticket := acquire(t, l, 1, r)
	ticket.Complete(&Feedback{Status: http.StatusTooManyRequests, Scope: ScopeShared, RetryAfter: time.Minute, HasLimit: true, Limit: 5, Remaining: 4, ResetAfter: time.Second})

	acquire(t, l, 1, r).Complete(limited(5, 3, time.Second))
}

func TestGlobalRateLimitBlocksEveryRouteOfTheToken(t *testing.T) {
	l := newLimiter(1000, 50*time.Millisecond)
	ticket := acquire(t, l, 1, parse("GET", "/api/v10/users/@me"))
	ticket.Complete(&Feedback{Status: http.StatusTooManyRequests, Scope: ScopeGlobal, RetryAfter: time.Second})

	blocked, err := l.Acquire(context.Background(), 1, parse("POST", "/api/v10/channels/9/messages"))
	if !errors.Is(err, ErrWaitTooLong) || !blocked.Global {
		t.Fatalf("other route after a global 429: err=%v global=%v", err, blocked.Global)
	}
	acquire(t, l, 2, parse("GET", "/api/v10/users/@me")).Complete(limited(5, 4, time.Second))
}

func TestWebhooksAndInteractionsSkipTheGlobalLimit(t *testing.T) {
	l := newLimiter(1, 10*time.Millisecond)
	acquire(t, l, 1, parse("GET", "/api/v10/users/@me")).Complete(limited(50, 49, time.Second))

	if _, err := l.Acquire(context.Background(), 1, parse("GET", "/api/v10/gateway/bot")); !errors.Is(err, ErrWaitTooLong) {
		t.Fatalf("second bot request with a limit of 1/s returned %v", err)
	}
	acquire(t, l, 1, parse("POST", "/api/v10/webhooks/1/token")).Complete(limited(5, 4, time.Second))
	for range 3 {
		acquire(t, l, 1, parse("POST", "/api/v10/interactions/1/token/callback")).Complete(&Feedback{Status: http.StatusNoContent})
	}
}

func TestLearnedBucketsAreSharedBetweenRoutes(t *testing.T) {
	l := newLimiter(1000, 50*time.Millisecond)
	add := parse("PUT", "/api/v10/channels/1/messages/2/reactions/x/@me")
	remove := parse("DELETE", "/api/v10/channels/1/messages/2/reactions/x/@me")

	for _, r := range []*route.Route{add, remove} {
		f := limited(1, 0, time.Minute)
		f.Bucket = "reactions-hash"
		acquire(t, l, 1, r).Complete(f)
	}

	for _, r := range []*route.Route{add, remove} {
		if _, err := l.Acquire(context.Background(), 1, r); !errors.Is(err, ErrWaitTooLong) {
			t.Fatalf("%s on an exhausted shared bucket returned %v", r.Template(), err)
		}
	}
	if _, err := l.Acquire(context.Background(), 1, parse("PUT", "/api/v10/channels/9/messages/2/reactions/x/@me")); err != nil {
		t.Fatalf("the same bucket in another channel returned %v", err)
	}
}

func TestBucketKeepsWhatItLearnedWhenTheHashArrives(t *testing.T) {
	l := newLimiter(1000, 50*time.Millisecond)
	r := parse("POST", "/api/v10/channels/1/messages")
	f := limited(1, 0, time.Minute)
	f.Bucket = "messages-hash"
	acquire(t, l, 1, r).Complete(f)

	if _, err := l.Acquire(context.Background(), 1, r); !errors.Is(err, ErrWaitTooLong) {
		t.Fatalf("request after learning the hash returned %v, want the exhausted bucket", err)
	}
	if l.Buckets() != 1 {
		t.Fatalf("%d buckets tracked, want the provisional one to be adopted", l.Buckets())
	}
}

func TestLateResponsesDoNotRefillTheWindow(t *testing.T) {
	l := newLimiter(1000, 50*time.Millisecond)
	r := parse("POST", "/api/v10/channels/1/messages")
	acquire(t, l, 1, r).Complete(limited(3, 2, time.Second))

	second := acquire(t, l, 1, r)
	third := acquire(t, l, 1, r)
	third.Complete(limited(3, 0, time.Second))
	second.Complete(limited(3, 1, time.Second))

	if _, err := l.Acquire(context.Background(), 1, r); !errors.Is(err, ErrWaitTooLong) {
		t.Fatalf("an out of order response refilled the bucket: %v", err)
	}
}

func TestCancelledWaitReturnsTheContextError(t *testing.T) {
	l := newLimiter(1000, 5*time.Second)
	r := parse("POST", "/api/v10/channels/1/messages")
	acquire(t, l, 1, r).Complete(limited(1, 0, 3*time.Second))

	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	if _, err := l.Acquire(ctx, 1, r); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("err = %v, want the context deadline", err)
	}
}

func TestFailedProbeLetsTheNextRequestProbe(t *testing.T) {
	l := newLimiter(1000, time.Second)
	r := parse("POST", "/api/v10/channels/1/messages")
	probe := acquire(t, l, 1, r)

	done := make(chan *Ticket)
	go func() { done <- acquire(t, l, 1, r) }()
	time.Sleep(20 * time.Millisecond)
	probe.Complete(&Feedback{})
	(<-done).Complete(limited(5, 4, time.Second))
}

func TestConcurrentRequestsNeverExceedTheBucket(t *testing.T) {
	l := newLimiter(10000, 2*time.Second)
	r := parse("POST", "/api/v10/channels/1/messages")
	acquire(t, l, 1, r).Complete(limited(5, 5, 300*time.Millisecond))

	started := time.Now()
	var early atomic.Int64
	var wg sync.WaitGroup
	for range 12 {
		wg.Go(func() {
			ticket := acquire(t, l, 1, r)
			if time.Since(started) < 250*time.Millisecond {
				early.Add(1)
			}
			ticket.Complete(&Feedback{Status: http.StatusOK})
		})
	}
	wg.Wait()
	if early.Load() != 5 {
		t.Fatalf("%d requests went out before the reset, want 5", early.Load())
	}
	if elapsed := time.Since(started); elapsed < 550*time.Millisecond {
		t.Fatalf("12 requests at 5 per 300ms finished in %v", elapsed)
	}
}

func TestSweepForgetsIdleBuckets(t *testing.T) {
	var clock atomic.Int64
	l := New(Config{GlobalLimit: 50, MaxWait: time.Second, IdleTTL: time.Minute}, clock.Load)
	acquire(t, l, 1, parse("GET", "/api/v10/users/@me")).Complete(limited(5, 4, time.Second))
	busy := acquire(t, l, 1, parse("GET", "/api/v10/gateway/bot"))

	clock.Store(int64(2 * time.Minute))
	if swept := l.Sweep(); swept != 1 {
		t.Fatalf("swept %d buckets, want only the idle one", swept)
	}
	busy.Complete(limited(5, 4, time.Second))
	if l.Buckets() != 1 {
		t.Fatalf("%d buckets left", l.Buckets())
	}
}

func TestSaturatedListsExhaustedBuckets(t *testing.T) {
	l := newLimiter(1000, time.Second)
	r := parse("POST", "/api/v10/channels/42/messages")
	acquire(t, l, 1, r).Complete(limited(5, 0, time.Minute))
	acquire(t, l, 1, parse("GET", "/api/v10/users/@me")).Complete(limited(5, 4, time.Minute))

	saturated := l.Saturated(10)
	if len(saturated) != 1 || saturated[0].Major != "42" || saturated[0].Limit != 5 {
		t.Fatalf("saturated = %+v", saturated)
	}
}

func steadyLimiter() *Limiter {
	var elapsed atomic.Int64
	return New(Config{GlobalLimit: 50, MaxWait: time.Second, IdleTTL: time.Minute}, func() int64 {
		return elapsed.Add(int64(time.Second))
	})
}

func TestAcquireOnAKnownBucketDoesNotAllocate(t *testing.T) {
	l := steadyLimiter()
	r := parse("POST", "/api/v10/channels/1/messages")
	f := limited(1_000_000, 1_000_000, 1000*time.Hour)
	acquire(t, l, 1, r).Complete(f)
	ctx := context.Background()

	allocs := testing.AllocsPerRun(1000, func() {
		ticket, _ := l.Acquire(ctx, 1, r)
		ticket.Complete(f)
	})
	if allocs != 0 {
		t.Errorf("Acquire and Complete allocate %v times", allocs)
	}
}

func BenchmarkAcquireComplete(b *testing.B) {
	l := steadyLimiter()
	r := parse("POST", "/api/v10/channels/1/messages")
	f := limited(1<<30, 1<<30, 1<<20*time.Hour)
	ctx := context.Background()
	b.ReportAllocs()
	for b.Loop() {
		ticket, _ := l.Acquire(ctx, 1, r)
		ticket.Complete(f)
	}
}

func BenchmarkAcquireCompleteParallel(b *testing.B) {
	l := steadyLimiter()
	f := limited(1<<30, 1<<30, 1<<20*time.Hour)
	ctx := context.Background()
	b.ReportAllocs()
	b.RunParallel(func(pb *testing.PB) {
		r := parse("POST", "/api/v10/channels/1/messages")
		for pb.Next() {
			ticket, _ := l.Acquire(ctx, 1, r)
			ticket.Complete(f)
		}
	})
}
