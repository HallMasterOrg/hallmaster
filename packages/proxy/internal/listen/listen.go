package listen

import (
	"context"
	"net"
)

func Shared(ctx context.Context, addr string) (net.Listener, error) {
	config := net.ListenConfig{Control: reusePort}
	return config.Listen(ctx, "tcp", addr)
}
