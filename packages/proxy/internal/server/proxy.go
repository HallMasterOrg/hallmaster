package server

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"time"

	"github.com/hallmasterorg/hallmaster/packages/proxy/internal/guard"
	"github.com/hallmasterorg/hallmaster/packages/proxy/internal/ratelimit"
	"github.com/hallmasterorg/hallmaster/packages/proxy/internal/route"
	"github.com/hallmasterorg/hallmaster/packages/proxy/internal/stats"
)

const (
	maxErrorBody       = 4 << 10
	unknownWebhookCode = 10015
)

var hopHeaders = []string{
	"Connection",
	"Proxy-Connection",
	"Keep-Alive",
	"Proxy-Authenticate",
	"Proxy-Authorization",
	"Te",
	"Trailer",
	"Transfer-Encoding",
	"Upgrade",
}

type Options struct {
	Upstream  *url.URL
	Transport http.RoundTripper
	Limiter   *ratelimit.Limiter
	Guard     *guard.Guard
	Stats     *stats.Recorder
	Logger    *slog.Logger
	Now       func() time.Time
}

type Proxy struct {
	upstream  *url.URL
	transport http.RoundTripper
	limiter   *ratelimit.Limiter
	guard     *guard.Guard
	stats     *stats.Recorder
	logger    *slog.Logger
	now       func() time.Time
}

func New(opts Options) *Proxy {
	if opts.Now == nil {
		opts.Now = time.Now
	}
	if opts.Stats == nil {
		opts.Stats = stats.New()
	}
	if opts.Logger == nil {
		opts.Logger = slog.Default()
	}
	return &Proxy{
		upstream:  opts.Upstream,
		transport: opts.Transport,
		limiter:   opts.Limiter,
		guard:     opts.Guard,
		stats:     opts.Stats,
		logger:    opts.Logger,
		now:       opts.Now,
	}
}

func (p *Proxy) ServeHTTP(w http.ResponseWriter, req *http.Request) {
	p.stats.Requests.Add(1)
	p.stats.InFlight.Add(1)
	defer p.stats.InFlight.Add(-1)

	r := route.Parse(req.Method, req.URL.Path, p.now())
	token := tokenKey(req.Header)
	routeStats := p.stats.Route(r.ID, r.Template)

	if !p.screen(w, req, token, &r, routeStats) {
		return
	}

	var ticket ratelimit.Ticket
	if p.limiter != nil {
		p.stats.Waiting.Add(1)
		acquired, err := p.limiter.Acquire(req.Context(), token, &r)
		p.stats.Waiting.Add(-1)
		p.stats.Queue.Observe(acquired.Waited)
		if err != nil {
			if errors.Is(err, ratelimit.ErrWaitTooLong) {
				p.stats.LocalLimited.Add(1)
				p.respond(routeStats, acquired.Waited, tooManyRequests(w, acquired.RetryAfter, acquired.Global, "queue"))
			}
			return
		}
		ticket = acquired
	}

	start := time.Now()
	resp, err := p.transport.RoundTrip(p.outgoing(req))
	p.stats.Upstream.Observe(time.Since(start))
	if err != nil {
		ticket.Complete(&ratelimit.Feedback{})
		if req.Context().Err() == nil {
			p.stats.UpstreamErrors.Add(1)
			p.logger.Warn("upstream request failed", "route", r.Template(), "err", err)
			p.respond(routeStats, ticket.Waited, upstreamFailure(w, err))
		}
		return
	}
	defer resp.Body.Close()

	feedback := ratelimit.ReadFeedback(resp.StatusCode, resp.Header)
	ticket.Complete(&feedback)
	invalid := p.observe(token, &r, &feedback)

	body := io.Reader(resp.Body)
	if p.guard != nil && resp.StatusCode == http.StatusNotFound && r.Kind == route.Webhook {
		head, _ := io.ReadAll(io.LimitReader(resp.Body, maxErrorBody))
		if discordCode(resp.Header, head) == unknownWebhookCode {
			p.guard.ObserveUnknownWebhook(&r)
		}
		body = io.MultiReader(bytes.NewReader(head), resp.Body)
	}

	p.stats.Status(resp.StatusCode)
	routeStats.Record(resp.StatusCode, ticket.Waited, invalid)

	header := w.Header()
	for key, values := range resp.Header {
		header[key] = values
	}
	removeHopHeaders(header)
	w.WriteHeader(resp.StatusCode)
	if _, err := io.Copy(w, body); err != nil && req.Context().Err() == nil {
		p.logger.Debug("copy upstream body", "route", r.Template(), "err", err)
	}
}

func (p *Proxy) screen(w http.ResponseWriter, req *http.Request, token uint64, r *route.Route, routeStats *stats.Route) bool {
	if p.guard == nil {
		return true
	}

	verdict := p.guard.Check(token, r)
	switch verdict.Action {
	case guard.RejectUnauthorized:
		p.block(routeStats, unauthorized(w))
	case guard.RejectUnknownWebhook:
		p.block(routeStats, unknownWebhook(w))
	case guard.RejectInvalidRequests:
		p.block(routeStats, tooManyRequests(w, verdict.RetryAfter, false, "invalid-requests"))
	case guard.Delay:
		timer := time.NewTimer(verdict.Delay)
		defer timer.Stop()
		select {
		case <-req.Context().Done():
			return false
		case <-timer.C:
		}
		return true
	default:
		return true
	}
	return false
}

func (p *Proxy) observe(token uint64, r *route.Route, f *ratelimit.Feedback) bool {
	if f.RateLimited() {
		p.stats.UpstreamLimited[f.Scope].Add(1)
		p.logger.Warn("discord rate limited a request",
			"route", r.Template(), "scope", scopeName(f.Scope), "retry_after", f.RetryAfter)
	}
	if p.guard == nil {
		return false
	}
	invalid := p.guard.Observe(token, r, f.Status, f.Scope == ratelimit.ScopeShared)
	if invalid {
		p.stats.Invalid.Add(1)
	}
	return invalid
}

func (p *Proxy) outgoing(req *http.Request) *http.Request {
	out := req.WithContext(req.Context())
	out.URL = &url.URL{
		Scheme:   p.upstream.Scheme,
		Host:     p.upstream.Host,
		Path:     req.URL.Path,
		RawPath:  req.URL.RawPath,
		RawQuery: req.URL.RawQuery,
	}
	out.Host = p.upstream.Host
	out.RequestURI = ""
	out.Close = false
	removeHopHeaders(out.Header)
	if req.ContentLength == 0 {
		out.Body = nil
	}
	return out
}

func (p *Proxy) respond(routeStats *stats.Route, waited time.Duration, status int) {
	p.stats.Status(status)
	routeStats.Record(status, waited, false)
}

func (p *Proxy) block(routeStats *stats.Route, status int) {
	p.stats.LocalRejected.Add(1)
	p.stats.Status(status)
	routeStats.Block()
}

func discordCode(header http.Header, body []byte) int {
	reader := io.Reader(bytes.NewReader(body))
	if header.Get("Content-Encoding") == "gzip" {
		unzipped, err := gzip.NewReader(reader)
		if err != nil {
			return 0
		}
		reader = unzipped
	}
	var payload struct {
		Code int `json:"code"`
	}
	if json.NewDecoder(io.LimitReader(reader, maxErrorBody)).Decode(&payload) != nil {
		return 0
	}
	return payload.Code
}

func tokenKey(h http.Header) uint64 {
	values := h["Authorization"]
	if len(values) == 0 || values[0] == "" {
		return 0
	}
	return route.HashString(values[0])
}

func removeHopHeaders(h http.Header) {
	for _, key := range hopHeaders {
		delete(h, key)
	}
}

func scopeName(scope ratelimit.Scope) string {
	switch scope {
	case ratelimit.ScopeGlobal:
		return "global"
	case ratelimit.ScopeShared:
		return "shared"
	default:
		return "user"
	}
}

func isTimeout(err error) bool {
	var timeout interface{ Timeout() bool }
	return errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &timeout) && timeout.Timeout())
}
