package stats

import (
	"net/http"
	"slices"
	"sync"
	"sync/atomic"
	"time"
)

const (
	maxRoutes  = 1000
	otherRoute = "other"
)

var Bounds = []time.Duration{
	time.Millisecond,
	5 * time.Millisecond,
	10 * time.Millisecond,
	25 * time.Millisecond,
	50 * time.Millisecond,
	100 * time.Millisecond,
	250 * time.Millisecond,
	500 * time.Millisecond,
	time.Second,
	2500 * time.Millisecond,
	5 * time.Second,
}

type Histogram struct {
	counts [12]atomic.Int64
	sum    atomic.Int64
}

func (h *Histogram) Observe(d time.Duration) {
	i, _ := slices.BinarySearch(Bounds, d)
	h.counts[i].Add(1)
	h.sum.Add(int64(d))
}

type HistogramSnapshot struct {
	Bounds []float64 `json:"boundsMs"`
	Counts []int64   `json:"counts"`
	SumMs  float64   `json:"sumMs"`
}

func (h *Histogram) Snapshot() HistogramSnapshot {
	s := HistogramSnapshot{
		Bounds: make([]float64, len(Bounds)),
		Counts: make([]int64, len(h.counts)),
		SumMs:  Milliseconds(time.Duration(h.sum.Load())),
	}
	for i, bound := range Bounds {
		s.Bounds[i] = Milliseconds(bound)
	}
	for i := range h.counts {
		s.Counts[i] = h.counts[i].Load()
	}
	return s
}

type Route struct {
	template    string
	requests    atomic.Int64
	rateLimited atomic.Int64
	invalid     atomic.Int64
	errors      atomic.Int64
	blocked     atomic.Int64
	waited      atomic.Int64
}

type Recorder struct {
	Requests        atomic.Int64
	InFlight        atomic.Int64
	Waiting         atomic.Int64
	UpstreamErrors  atomic.Int64
	Statuses        [6]atomic.Int64
	UpstreamLimited [3]atomic.Int64
	LocalLimited    atomic.Int64
	LocalRejected   atomic.Int64
	Invalid         atomic.Int64
	Queue           Histogram
	Upstream        Histogram

	routes    sync.Map
	routeSize atomic.Int64
	other     *Route
}

func New() *Recorder {
	return &Recorder{other: &Route{template: otherRoute}}
}

func (r *Recorder) Route(id uint64, template func() string) *Route {
	if existing, ok := r.routes.Load(id); ok {
		return existing.(*Route)
	}
	if r.routeSize.Load() >= maxRoutes {
		return r.other
	}
	actual, loaded := r.routes.LoadOrStore(id, &Route{template: template()})
	if !loaded {
		r.routeSize.Add(1)
	}
	return actual.(*Route)
}

func (r *Recorder) Template(id uint64) string {
	if existing, ok := r.routes.Load(id); ok {
		return existing.(*Route).template
	}
	return otherRoute
}

func (r *Recorder) Status(code int) {
	if class := code / 100; class >= 1 && class <= 5 {
		r.Statuses[class].Add(1)
	}
}

func (route *Route) Record(status int, waited time.Duration, invalid bool) {
	route.requests.Add(1)
	route.waited.Add(int64(waited))
	switch {
	case status == http.StatusTooManyRequests:
		route.rateLimited.Add(1)
	case status >= http.StatusInternalServerError:
		route.errors.Add(1)
	}
	if invalid {
		route.invalid.Add(1)
	}
}

func (route *Route) Block() {
	route.requests.Add(1)
	route.blocked.Add(1)
}

type RouteSnapshot struct {
	Route       string  `json:"route"`
	Requests    int64   `json:"requests"`
	RateLimited int64   `json:"rateLimited"`
	Invalid     int64   `json:"invalid"`
	Errors      int64   `json:"errors"`
	Blocked     int64   `json:"blocked"`
	AvgWaitedMs float64 `json:"avgWaitedMs"`
	TotalWaitMs float64 `json:"totalWaitedMs"`
}

func (r *Recorder) Routes(limit int) []RouteSnapshot {
	var routes []RouteSnapshot
	collect := func(route *Route) {
		requests := route.requests.Load()
		if requests == 0 {
			return
		}
		waited := time.Duration(route.waited.Load())
		routes = append(routes, RouteSnapshot{
			Route:       route.template,
			Requests:    requests,
			RateLimited: route.rateLimited.Load(),
			Invalid:     route.invalid.Load(),
			Errors:      route.errors.Load(),
			Blocked:     route.blocked.Load(),
			AvgWaitedMs: Milliseconds(waited / time.Duration(requests)),
			TotalWaitMs: Milliseconds(waited),
		})
	}
	r.routes.Range(func(_, value any) bool {
		collect(value.(*Route))
		return true
	})
	collect(r.other)

	slices.SortFunc(routes, func(a, b RouteSnapshot) int {
		return int(b.Requests - a.Requests)
	})
	if len(routes) > limit {
		routes = routes[:limit]
	}
	return routes
}

func Milliseconds(d time.Duration) float64 {
	return float64(d) / float64(time.Millisecond)
}
