package main

// How much the browser's port carries.
//
// Over SSH every byte between the browser and webtmux passes through
// pipeFront (front.go), so the launcher can count it there for free. The
// count is the browser's traffic only: the launcher's own health checks go
// straight to the ssh forward and never cross the front. It is payload, as the
// browser and webtmux see it — what ssh adds on the wire (encryption, framing,
// keepalives, compression) is not in it.
//
// Once a minute that had traffic, a line says what moved in that minute and
// since the launcher started; a quiet minute prints nothing, so a launcher left
// for days does not fill its console with zeros. The total is printed once
// more when the launcher exits. Local mode has no front — webtmux binds the
// browser's port itself — so there is nothing to count there.

import (
	"context"
	"fmt"
	"io"
	"sync/atomic"
	"time"
)

// defaultTrafficEvery is how often a traffic line may be printed.
const defaultTrafficEvery = time.Minute

// traffic counts bytes through the front, in each direction.
type traffic struct {
	down atomic.Int64 // webtmux to the browser
	up   atomic.Int64 // the browser to webtmux
}

// trafficSetting turns --traffic-every into supervisor.trafficEvery, where
// zero means the default rather than never.
func trafficSetting(flag time.Duration) time.Duration {
	if flag <= 0 {
		return -1
	}
	return flag
}

// countingWriter adds what it writes to n.
type countingWriter struct {
	w io.Writer
	n *atomic.Int64
}

func (c countingWriter) Write(p []byte) (int, error) {
	n, err := c.w.Write(p)
	c.n.Add(int64(n))
	return n, err
}

// reportTraffic prints a traffic line every `every` that had traffic, and the
// totals once ctx ends, if anything moved at all.
func reportTraffic(ctx context.Context, out io.Writer, t *traffic, every time.Duration) {
	tick := time.NewTicker(every)
	defer tick.Stop()
	per := every.String()
	if every == time.Minute {
		per = "minute"
	}
	var lastDown, lastUp int64
	for {
		select {
		case <-ctx.Done():
			if d, u := t.down.Load(), t.up.Load(); d+u > 0 {
				fmt.Fprintf(out, "\rtraffic total: %s down, %s up%s\n", humanBytes(d), humanBytes(u), pad)
			}
			return
		case <-tick.C:
		}
		d, u := t.down.Load(), t.up.Load()
		if d == lastDown && u == lastUp {
			continue
		}
		fmt.Fprintf(out, "\rtraffic: %s down, %s up in the last %s (%s/s); %s down, %s up in all%s\n",
			humanBytes(d-lastDown), humanBytes(u-lastUp), per,
			humanBytes(int64(float64(d-lastDown+u-lastUp)/every.Seconds())),
			humanBytes(d), humanBytes(u), pad)
		lastDown, lastUp = d, u
	}
}

// pad blanks out the rest of a "reconnecting…" line the report may overwrite.
const pad = "        "

// humanBytes renders n in B, KB, MB, GB or TB, powers of 1024.
func humanBytes(n int64) string {
	if n < 1024 {
		return fmt.Sprintf("%d B", n)
	}
	f := float64(n)
	for _, unit := range []string{"KB", "MB", "GB"} {
		if f /= 1024; f < 1024 {
			return fmt.Sprintf("%.1f %s", f, unit)
		}
	}
	return fmt.Sprintf("%.1f TB", f/1024)
}
