//go:build !(linux && (amd64 || arm64))

package listen

import "syscall"

func reusePort(_, _ string, _ syscall.RawConn) error {
	return nil
}
