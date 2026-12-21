package guard

import (
	"net/http"
	"sync"
	"sync/atomic"
	"time"

	"github.com/hallmasterorg/hallmaster/packages/proxy/internal/route"
)

const (
	slotCount      = 60
	slotWidth      = int64(10 * time.Second)
	Window         = time.Duration(slotCount * slotWidth)
	tokenBlock     = int64(time.Minute)
	webhookBlock   = int64(5 * time.Minute)
	routeMemory    = int64(time.Minute)
	maxSlowdown    = 2 * time.Second
	executeWebhook = "/webhooks/{webhooks}/{token}"
)

type Level uint8

const (
	Normal Level = iota
	Warning
	Slowdown
	Stopped
)

func (l Level) String() string {
	switch l {
	case Warning:
		return "warning"
	case Slowdown:
		return "slowdown"
	case Stopped:
		return "stopped"
	default:
		return "normal"
	}
}

type Action uint8

const (
	Pass Action = iota
	Delay
	RejectUnauthorized
	RejectUnknownWebhook
	RejectInvalidRequests
)

type Verdict struct {
	Action     Action
	Delay      time.Duration
	RetryAfter time.Duration
}

type slot struct {
	epoch atomic.Int64
	count atomic.Int64
}

type Guard struct {
	limit int64
	clock func() int64

	slots    [slotCount]slot
	tokens   sync.Map
	webhooks sync.Map
	routes   sync.Map
}

func New(limit int, clock func() int64) *Guard {
	return &Guard{limit: int64(limit), clock: clock}
}

func (g *Guard) Limit() int {
	return int(g.limit)
}

func (g *Guard) Count() int {
	now := g.clock()
	current := now / slotWidth
	var total int64
	for i := range g.slots {
		s := &g.slots[i]
		if epoch := s.epoch.Load(); current-epoch < slotCount {
			total += s.count.Load()
		}
	}
	return int(total)
}

func (g *Guard) Level() Level {
	return g.level(int64(g.Count()))
}

func (g *Guard) level(count int64) Level {
	switch {
	case count*100 >= g.limit*95:
		return Stopped
	case count*100 >= g.limit*75:
		return Slowdown
	case count*100 >= g.limit*50:
		return Warning
	default:
		return Normal
	}
}

func (g *Guard) Check(token uint64, r *route.Route) Verdict {
	if r.Kind == route.Interaction {
		return Verdict{}
	}
	now := g.clock()

	if token != 0 && r.Kind == route.Bot && blocked(&g.tokens, token, now) {
		return Verdict{Action: RejectUnauthorized}
	}
	if r.Kind == route.Webhook && blocked(&g.webhooks, r.Major, now) {
		return Verdict{Action: RejectUnknownWebhook}
	}

	count := int64(g.Count())
	switch g.level(count) {
	case Stopped:
		return Verdict{Action: RejectInvalidRequests, RetryAfter: time.Duration(slotWidth - now%slotWidth)}
	case Slowdown:
		if !blocked(&g.routes, r.ID, now) {
			return Verdict{}
		}
		over := float64(count*100-g.limit*75) / float64(g.limit*20)
		return Verdict{Action: Delay, Delay: time.Duration(min(over, 1) * float64(maxSlowdown))}
	}
	return Verdict{}
}

func (g *Guard) Observe(token uint64, r *route.Route, status int, shared bool) bool {
	if !invalid(status, shared) {
		return false
	}
	now := g.clock()
	g.add(now)
	g.remember(&g.routes, r.ID, now+routeMemory)

	if status == http.StatusUnauthorized && token != 0 && r.Kind == route.Bot {
		g.remember(&g.tokens, token, now+tokenBlock)
	}
	return true
}

func (g *Guard) ObserveUnknownWebhook(r *route.Route) {
	if r.Kind == route.Webhook && r.Is(executeWebhook) {
		g.remember(&g.webhooks, r.Major, g.clock()+webhookBlock)
	}
}

func (g *Guard) Forget(token uint64) {
	g.tokens.Delete(token)
}

func (g *Guard) Sweep() {
	now := g.clock()
	for _, m := range []*sync.Map{&g.tokens, &g.webhooks, &g.routes} {
		m.Range(func(key, value any) bool {
			if value.(*atomic.Int64).Load() <= now {
				m.Delete(key)
			}
			return true
		})
	}
}

func (g *Guard) add(now int64) {
	epoch := now / slotWidth
	s := &g.slots[epoch%slotCount]
	for {
		current := s.epoch.Load()
		if current == epoch {
			s.count.Add(1)
			return
		}
		if s.epoch.CompareAndSwap(current, epoch) {
			s.count.Store(1)
			return
		}
	}
}

func (g *Guard) remember(m *sync.Map, key uint64, until int64) {
	if existing, ok := m.Load(key); ok {
		existing.(*atomic.Int64).Store(until)
		return
	}
	value := &atomic.Int64{}
	value.Store(until)
	if existing, loaded := m.LoadOrStore(key, value); loaded {
		existing.(*atomic.Int64).Store(until)
	}
}

func blocked(m *sync.Map, key uint64, now int64) bool {
	value, ok := m.Load(key)
	return ok && value.(*atomic.Int64).Load() > now
}

func invalid(status int, shared bool) bool {
	switch status {
	case http.StatusUnauthorized, http.StatusForbidden:
		return true
	case http.StatusTooManyRequests:
		return !shared
	}
	return false
}
