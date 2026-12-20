package guard

import (
	"net/http"
	"sync/atomic"
	"testing"
	"time"

	"github.com/hallmasterorg/hallmaster/packages/proxy/internal/route"
)

var now = time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)

func parse(method, path string) *route.Route {
	r := route.Parse(method, path, now)
	return &r
}

func newGuard(limit int) (*Guard, *atomic.Int64) {
	var clock atomic.Int64
	clock.Store(int64(time.Hour))
	return New(limit, clock.Load), &clock
}

func TestCountSlidesOverTenMinutes(t *testing.T) {
	g, clock := newGuard(100)
	r := parse("GET", "/api/v10/guilds/1")
	for range 10 {
		g.Observe(1, r, http.StatusForbidden, false)
	}
	clock.Add(int64(5 * time.Minute))
	for range 5 {
		g.Observe(1, r, http.StatusForbidden, false)
	}
	if got := g.Count(); got != 15 {
		t.Fatalf("count = %d, want 15", got)
	}
	clock.Add(int64(5*time.Minute + 10*time.Second))
	if got := g.Count(); got != 5 {
		t.Fatalf("count after the first batch expired = %d, want 5", got)
	}
	clock.Add(int64(10 * time.Minute))
	if got := g.Count(); got != 0 {
		t.Fatalf("count after the window = %d, want 0", got)
	}
}

func TestOnlyInvalidResponsesCount(t *testing.T) {
	g, _ := newGuard(100)
	r := parse("GET", "/api/v10/guilds/1")
	for _, status := range []int{200, 204, 400, 404, 500} {
		if g.Observe(1, r, status, false) {
			t.Errorf("status %d counted as invalid", status)
		}
	}
	if g.Observe(1, r, http.StatusTooManyRequests, true) {
		t.Error("a shared 429 counted as invalid")
	}
	for _, status := range []int{401, 403, 429} {
		if !g.Observe(2, r, status, false) {
			t.Errorf("status %d not counted", status)
		}
	}
	if got := g.Count(); got != 3 {
		t.Fatalf("count = %d, want 3", got)
	}
}

func TestLevels(t *testing.T) {
	g, _ := newGuard(100)
	r := parse("GET", "/api/v10/guilds/1")
	steps := []struct {
		total int
		level Level
	}{{49, Normal}, {50, Warning}, {75, Slowdown}, {95, Stopped}}
	count := 0
	for _, step := range steps {
		for ; count < step.total; count++ {
			g.Observe(0, r, http.StatusForbidden, false)
		}
		if got := g.Level(); got != step.level {
			t.Errorf("level at %d = %s, want %s", step.total, got, step.level)
		}
	}
}

func TestSlowdownOnlyDelaysRoutesThatFail(t *testing.T) {
	g, _ := newGuard(100)
	failing := parse("GET", "/api/v10/guilds/1/bans")
	for range 85 {
		g.Observe(1, failing, http.StatusForbidden, false)
	}

	verdict := g.Check(1, failing)
	if verdict.Action != Delay || verdict.Delay != time.Second {
		t.Fatalf("failing route verdict = %+v, want a 1s delay halfway through the slowdown", verdict)
	}
	if verdict := g.Check(1, parse("POST", "/api/v10/channels/2/messages")); verdict.Action != Pass {
		t.Fatalf("healthy route verdict = %+v", verdict)
	}
}

func TestStoppedRejectsEverythingButInteractions(t *testing.T) {
	g, _ := newGuard(100)
	r := parse("GET", "/api/v10/guilds/1")
	for range 95 {
		g.Observe(1, r, http.StatusForbidden, false)
	}

	verdict := g.Check(1, parse("POST", "/api/v10/channels/2/messages"))
	if verdict.Action != RejectInvalidRequests || verdict.RetryAfter <= 0 || verdict.RetryAfter > 10*time.Second {
		t.Fatalf("verdict = %+v", verdict)
	}
	if verdict := g.Check(1, parse("POST", "/api/v10/interactions/1/token/callback")); verdict.Action != Pass {
		t.Fatalf("interaction verdict = %+v", verdict)
	}
}

func TestUnauthorizedTokenIsBlockedForAMinute(t *testing.T) {
	g, clock := newGuard(10000)
	r := parse("GET", "/api/v10/users/@me")
	g.Observe(7, r, http.StatusUnauthorized, false)

	if verdict := g.Check(7, parse("POST", "/api/v10/channels/1/messages")); verdict.Action != RejectUnauthorized {
		t.Fatalf("verdict for the invalid token = %+v", verdict)
	}
	if verdict := g.Check(8, r); verdict.Action != Pass {
		t.Fatalf("verdict for another token = %+v", verdict)
	}
	if verdict := g.Check(7, parse("POST", "/api/v10/webhooks/1/token")); verdict.Action != Pass {
		t.Fatalf("webhook verdict for the invalid token = %+v", verdict)
	}

	clock.Add(int64(time.Minute + time.Second))
	if verdict := g.Check(7, r); verdict.Action != Pass {
		t.Fatalf("verdict after the block = %+v", verdict)
	}

	g.Observe(7, r, http.StatusUnauthorized, false)
	g.Forget(7)
	if verdict := g.Check(7, r); verdict.Action != Pass {
		t.Fatalf("verdict after Forget = %+v", verdict)
	}
}

func TestUnknownWebhookIsBlocked(t *testing.T) {
	g, clock := newGuard(10000)
	execute := parse("POST", "/api/v10/webhooks/1/token")
	g.ObserveUnknownWebhook(execute)
	g.ObserveUnknownWebhook(parse("PATCH", "/api/v10/webhooks/2/token/messages/3"))

	if verdict := g.Check(0, execute); verdict.Action != RejectUnknownWebhook {
		t.Fatalf("verdict = %+v", verdict)
	}
	if verdict := g.Check(0, parse("POST", "/api/v10/webhooks/1/other")); verdict.Action != Pass {
		t.Fatalf("verdict for another token = %+v", verdict)
	}
	if verdict := g.Check(0, parse("POST", "/api/v10/webhooks/2/token")); verdict.Action != Pass {
		t.Fatalf("a 404 on a webhook message blocked the webhook: %+v", verdict)
	}

	clock.Add(int64(6 * time.Minute))
	g.Sweep()
	if verdict := g.Check(0, execute); verdict.Action != Pass {
		t.Fatalf("verdict after the block = %+v", verdict)
	}
}

func TestCheckDoesNotAllocate(t *testing.T) {
	g, _ := newGuard(10000)
	r := parse("POST", "/api/v10/channels/1/messages")
	allocs := testing.AllocsPerRun(1000, func() {
		_ = g.Check(1, r)
	})
	if allocs != 0 {
		t.Errorf("Check allocates %v times", allocs)
	}
}
