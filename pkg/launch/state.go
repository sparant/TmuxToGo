package launch

// The kinds of Deps.State, for a front-end that shows progress without a
// console. Each is emitted where the console prints the matching line; the
// detail is a short human-readable string.
const (
	// StateProbing: asking the target what it has. Detail: the target.
	StateProbing = "probing"
	// StateDeploying: installing tmuxtogo on the target (fetching it or
	// pushing it, whichever applies). Detail: where it comes from.
	StateDeploying = "deploying"
	// StateStarting: the supervisor starts — the connection and, unless an
	// already-running tmuxtogo was adopted, tmuxtogo with it. Detail: the URL.
	StateStarting = "starting"
	// StateReady: tmuxtogo answers through the connection, the first time or
	// again after a reconnect. Detail: the URL.
	StateReady = "ready"
	// StateEnded: the connection ended or stopped answering. Detail: why.
	StateEnded = "ended"
	// StateReconnecting: about to try again, now or after a delay. Detail:
	// why, or the attempt number and the delay.
	StateReconnecting = "reconnecting"
	// StateStopped: the context ended and the supervisor stopped. Detail: "".
	StateStopped = "stopped"
)

// stateFunc is Deps.State; calling a nil one does nothing.
type stateFunc func(kind, detail string)

func (f stateFunc) emit(kind, detail string) {
	if f != nil {
		f(kind, detail)
	}
}
