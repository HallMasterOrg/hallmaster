//go:build linux && (amd64 || arm64)

package listen

import "syscall"

const soReusePort = 0xf

func reusePort(_, _ string, conn syscall.RawConn) error {
	var err error
	if control := conn.Control(func(fd uintptr) {
		err = syscall.SetsockoptInt(int(fd), syscall.SOL_SOCKET, soReusePort, 1)
	}); control != nil {
		return control
	}
	return err
}
