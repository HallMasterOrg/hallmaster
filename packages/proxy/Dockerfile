# syntax=docker/dockerfile:1.7
FROM --platform=$BUILDPLATFORM golang:1.27-alpine AS builder

ARG VERSION=dev
ARG TARGETOS=linux
ARG TARGETARCH

WORKDIR /src

COPY go.mod ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download

COPY . .
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH \
    go build -trimpath -ldflags="-s -w -X main.version=${VERSION}" -o /out/proxy .

FROM builder AS discord-mock-builder
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH \
    go build -trimpath -ldflags="-s -w" -o /out/discord-mock ./internal/discordmock/cmd

FROM scratch AS discord-mock
COPY --from=discord-mock-builder /out/discord-mock /discord-mock
USER 65534:65534
EXPOSE 3000
ENTRYPOINT ["/discord-mock"]

FROM scratch

COPY --from=builder /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/
COPY --from=builder /out/proxy /proxy

USER 65534:65534

ENV PROXY_PORT=8080 \
    PROXY_ADMIN_PORT=9090

EXPOSE 8080 9090

HEALTHCHECK --interval=5s --timeout=3s --start-period=10s --start-interval=1s --retries=3 CMD ["/proxy", "health"]

ENTRYPOINT ["/proxy"]
