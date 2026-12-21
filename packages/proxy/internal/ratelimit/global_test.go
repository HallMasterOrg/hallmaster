package ratelimit

import "testing"

const second = int64(1e9)

func reserveAll(t *testing.T, g *global, now int64, limit int, waits ...int64) {
	t.Helper()
	for i, want := range waits {
		wait, ok := g.reserve(now, limit, 10*second)
		if !ok || wait != want {
			t.Fatalf("request %d with a limit of %d waited %d, want %d", i, limit, wait, want)
		}
	}
}

func TestRaisingTheGlobalLimitKeepsRecentDepartures(t *testing.T) {
	var g global
	reserveAll(t, &g, 0, 2, 0, 0)
	reserveAll(t, &g, 0, 3, 0, globalWindow)
}

func TestLoweringTheGlobalLimitKeepsRecentDepartures(t *testing.T) {
	var g global
	reserveAll(t, &g, 0, 3, 0, 0, 0)
	reserveAll(t, &g, second/2, 2, globalWindow-second/2)
}
