# NAT verification (T-018, part A)

The Linux-only scratch harness under `work/t-018/` runs two agent-browser Chrome sessions in separate rootless home
network namespaces. Two router namespaces NAT onto a public namespace with a local Nostr signaling relay over WSS,
a STUN/TURN server, and the game development server behind an HTTPS proxy. A self-signed test certificate is trusted
by its public-key hash in the test Chrome sessions. The scratch harness is not a production server or hosting choice.

Run `work/t-018/topology.sh a1`, `work/t-018/topology.sh a2`, or `work/t-018/topology.sh a3` from the repository
root. The game assets and compiled WASM required by the T-066 development test must already exist. Logs are written
under `work/t-018/`. A1 uses port-preserving masquerade and forwards the router's high UDP ports to its single home
client; this approximates endpoint-independent mapping and filtering but also admits traffic to ports with no mapping.
A2 and A3 use fully randomized masquerade and connection-tracked filtering. A two-destination UDP probe records
whether the same local port has the same or different public ports. The port-forwarding approximation and the probe
do not establish equivalence to every real NAT implementation.

A1 and A2 run the T-066 two-turn, confirmed-hash, HUD and console checks and sample selected ICE candidate types and
`currentRoundTripTime` once a second. Reported p50/p95 are the nearest-rank percentiles of those samples, not
independent packet RTTs. Frame loss is a snapshot comparison of each sender's accepted frames with the opposite
receiver's count. Because the snapshots are asynchronous and frames can still be in flight, their differences are
only an apparent loss estimate, not a definitive loss measurement. A3 checks for a visible connection failure for
about 60 seconds; with no selected pair there is no ICE RTT or frame loss to report. A failed peer connection reports `Connection failed` in the network panel; an empty room continues to wait. Part B on a real second network is deferred by the owner until after
the MVP.
