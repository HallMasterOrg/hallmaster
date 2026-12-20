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
		g.departures = resize(g.departures, g.next, limit)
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

func resize(departures []int64, next, limit int) []int64 {
	resized := make([]int64, limit)
	for i := range resized {
		resized[i] = longAgo
	}
	kept := min(len(departures), limit)
	for i := range kept {
		resized[limit-kept+i] = departures[(next+len(departures)-kept+i)%len(departures)]
	}
	return resized
}
