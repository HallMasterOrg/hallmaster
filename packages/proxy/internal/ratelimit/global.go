package ratelimit

import (
	"sync"
	"sync/atomic"
	"time"
)

const (
	globalWindow = int64(time.Second + 50*time.Millisecond)
	longAgo      = -1 << 62
)

type global struct {
	lastUsed atomic.Int64

	mu           sync.Mutex
	departures   []int64
	next         int
	blockedUntil int64
}

func (g *global) reserve(now int64, limit int, maxWait int64) (int64, bool) {
	g.mu.Lock()
	defer g.mu.Unlock()

	if len(g.departures) != limit {
		g.departures = make([]int64, limit)
		for i := range g.departures {
			g.departures[i] = longAgo
		}
		g.next = 0
	}

	at := max(now, g.departures[g.next]+globalWindow, g.blockedUntil)
	wait := at - now
	if wait > maxWait {
		return wait, false
	}
	g.departures[g.next] = at
	g.next = (g.next + 1) % limit
	return wait, true
}

func (g *global) block(until int64) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.blockedUntil = max(g.blockedUntil, until)
}
