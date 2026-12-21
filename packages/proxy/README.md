# HallMaster proxy

A rate limiting proxy in front of the Discord REST API. Every cluster of a bot sends its requests through it, so they share the limits of the token instead of each one following them on its own. It has no dependency outside the Go standard library and ships as a 10 MB image.

The backend runs it for you once it is turned on in the dashboard: you do not need to start it yourself.

## What it does

- **Global limit.** Requests of a token leave at most `PROXY_GLOBAL_LIMIT` times per second (a sliding window of one second plus 50 ms for the network jitter). A global `429` from Discord holds every request of the token until its `Retry-After`. Webhooks and interactions skip the global limit, as on Discord.
- **Route limits.** The proxy learns each bucket from the `X-RateLimit-*` headers, per major parameter (channel, guild, webhook), and queues the requests that would go over it. A bucket it does not know yet lets one request through to learn it.
- **Bounded waits.** A request that would wait longer than `PROXY_MAX_WAIT` gets a `429` right away, shaped like Discord's (`retry_after`, `Retry-After`, `X-RateLimit-Scope`), with `X-Hallmaster-Proxy: queue`.
- **Invalid requests.** `401`, `403` and non-shared `429` answers are counted over 10 minutes. From 75% of `PROXY_INVALID_LIMIT` the routes that failed recently are slowed down. From 95% the proxy answers every request itself with a `429`, except interactions, until the count goes back under it. A token Discord refused is blocked for a minute, and a webhook Discord reports as unknown (code `10015`) for five.
- **Zero-downtime swaps.** The public port is opened with `SO_REUSEPORT`, so a new proxy can listen beside the old one in the same network namespace. On `SIGTERM` the proxy stops accepting, finishes its requests and exits.

## Configuration

| Variable | Default | |
|---|---|---|
| `PROXY_PORT` | `8080` | Port the bots call |
| `PROXY_ADMIN_PORT` | `9090` | Port of the health check, the stats and the metrics |
| `PROXY_ADMIN_TOKEN` | | Bearer token of `/stats`, `/metrics` and `/global-limit`. They answer `401` when it is empty |
| `PROXY_UPSTREAM_URL` | `https://discord.com` | Where the requests go |
| `PROXY_GLOBAL_LIMIT` | `50` | Requests per second per token |
| `PROXY_INVALID_LIMIT` | `10000` | Invalid requests allowed in 10 minutes |
| `PROXY_MAX_WAIT` | `5s` | Longest a request waits for a rate limit |
| `PROXY_UPSTREAM_TIMEOUT` | `30s` | Longest Discord has to answer |
| `PROXY_SHUTDOWN_TIMEOUT` | `10s` | Longest the proxy drains on `SIGTERM` |
| `PROXY_LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error` |

## Admin port

| Route | |
|---|---|
| `GET /healthz` | `200` while the proxy serves, `503` while it drains. Open, used by the image `HEALTHCHECK` (`proxy health`) |
| `GET /stats` | Counters, latency histograms, busiest routes and saturated buckets, as JSON |
| `GET /metrics` | The same counters for Prometheus |
| `PUT /global-limit` | `{"globalLimit": 120}` changes the global limit without a restart |

## How HallMaster runs it

- `hallmaster-proxy` runs `proxy pause`. It never changes: it holds the address the clusters call, on the `hallmaster-proxy` network, and publishes the two admin ports on `127.0.0.1`.
- `hallmaster-proxy-9090` or `hallmaster-proxy-9091` is the proxy itself, in the network namespace of the container above, with its admin port on 9090 or 9091.

To update, the backend starts the proxy in the free slot, waits until it is healthy, then stops the old one. Both listen on 8080 in between, so no request is refused. The new proxy starts with empty buckets and learns them again from Discord's headers.

The clusters only get `DISCORD_API_URL` while a proxy is healthy. When it cannot start after being turned on, the backend turns it back off and answers `424` with the reason. When HallMaster itself runs in a container, it joins the `hallmaster-proxy` network to read the stats.

The backend settings:

| Variable | Default | |
|---|---|---|
| `PROXY_IMAGE` | `ghcr.io/hallmasterorg/hallmaster-discord-proxy:latest` | Image of the proxy |
| `PROXY_UPSTREAM_URL` | | Sends the proxy to a fake Discord, for development |
| `PROXY_STATS_INTERVAL_SECONDS` | `5` | How often the backend reads the stats and checks the containers |

## Development

Go is only needed in a container:

```sh
docker run --rm -v "$PWD":/src -w /src golang:1.27 go test -race ./...
docker run --rm -v "$PWD":/src -w /src golang:1.27 go test -run '^$' -bench . -benchmem ./...
docker run --rm -v "$PWD":/src -w /src golangci/golangci-lint:latest golangci-lint run
```

`docker build --target discord-mock -t hallmaster-discord-mock .` builds a fake Discord with a global limit and per route buckets (`MOCK_GLOBAL_LIMIT`, `MOCK_BUCKET_LIMIT`, `MOCK_BUCKET_WINDOW_MS`, `MOCK_LATENCY_MS`), handy to watch the proxy at work.
