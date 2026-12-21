package server

import (
	"time"

	"github.com/hallmasterorg/hallmaster/packages/proxy/internal/guard"
	"github.com/hallmasterorg/hallmaster/packages/proxy/internal/ratelimit"
	"github.com/hallmasterorg/hallmaster/packages/proxy/internal/stats"
)

var statusClasses = []string{"", "1xx", "2xx", "3xx", "4xx", "5xx"}

func (p *Proxy) Snapshot(version string, startedAt time.Time, maxWait time.Duration) Snapshot {
	s := p.stats
	snapshot := Snapshot{
		Version:       version,
		StartedAt:     startedAt,
		UptimeSeconds: time.Since(startedAt).Seconds(),
		MaxWaitMs:     stats.Milliseconds(maxWait),
		Requests:      s.Requests.Load(),
		InFlight:      s.InFlight.Load(),
		Waiting:       s.Waiting.Load(),
		Statuses:      make(map[string]int64, len(statusClasses)-1),
		UpstreamError: s.UpstreamErrors.Load(),
		RateLimited: RateLimitedSnapshot{
			User:   s.UpstreamLimited[ratelimit.ScopeUser].Load(),
			Global: s.UpstreamLimited[ratelimit.ScopeGlobal].Load(),
			Shared: s.UpstreamLimited[ratelimit.ScopeShared].Load(),
			Local:  s.LocalLimited.Load(),
		},
		Rejected: s.LocalRejected.Load(),
		Invalid: InvalidSnapshot{
			WindowSeconds: int(guard.Window.Seconds()),
			Level:         guard.Normal.String(),
			Total:         s.Invalid.Load(),
		},
		Queue:    s.Queue.Snapshot(),
		Upstream: s.Upstream.Snapshot(),
		Buckets:  BucketsSnapshot{Saturated: []BucketSnapshot{}},
		Routes:   s.Routes(topRoutes),
	}
	for class := 1; class < len(statusClasses); class++ {
		snapshot.Statuses[statusClasses[class]] = s.Statuses[class].Load()
	}
	if snapshot.Routes == nil {
		snapshot.Routes = []stats.RouteSnapshot{}
	}

	if p.guard != nil {
		snapshot.Invalid.Window = p.guard.Count()
		snapshot.Invalid.Limit = p.guard.Limit()
		snapshot.Invalid.Level = p.guard.Level().String()
	}
	if p.limiter != nil {
		snapshot.GlobalLimit = p.limiter.GlobalLimit()
		snapshot.Buckets.Tracked = p.limiter.Buckets()
		for _, b := range p.limiter.Saturated(topBuckets) {
			snapshot.Buckets.Saturated = append(snapshot.Buckets.Saturated, BucketSnapshot{
				Route:     s.Template(b.Route),
				Major:     b.Major,
				Waiters:   b.Waiters,
				Limit:     b.Limit,
				ResetInMs: stats.Milliseconds(b.ResetIn),
			})
		}
	}
	return snapshot
}
