# WebSocket and Yjs benchmarks

**Local experiment, January 1, 2027. No server selected.** The [spec](spec.md) defines delivery guarantees and the
[scaling plan](scaling.md) describes production checks. All trials used loopback on a single Windows x64 workstation
with an AMD Ryzen AI Max+ Pro 395, 32 logical processors, Node 26.15.1 and Rust 1.99.0. No cloud deployment, WAN, TLS,
reverse proxy, editor, browser painting, authentication service or durable database was in the timed path. These numbers
describe the tested implementations and host. See the [Linux self-hosting tests](self-hosting.md) for Yrs replay,
multiple CPU cores, larger rooms and connection costs.

## Reading the tables

Each entry is the median of three independent run statistics. P95 is the 95th percentile across recipient deliveries in
one run. The worst p95 column shows the slowest trial's p95. Clock start and finish are in the same Node load generator,
separate from the server process. Use a monotonic clock and nearest-rank quantiles. Time starts immediately before
sending or applying the local transaction. Sender scheduling drift is reported separately in the trial files. Runs use
new servers, a warm-up and staggered senders, with server order rotated or alternated. The operating system and
concurrent desktop load were uncontrolled. A separate PowerShell sampler read the server process's peak working set and
CPU time. Windows CPU accounting was coarse, especially for short quiet runs. Memory includes the runtime. Do not
interpret process CPU ticks as time spent only on collaboration.

## Binary relay

A fresh single-threaded server takes a 128-byte binary message and forwards it to every other client in one room. There
is no echo to the sender. Compression is off. Each client uses `ws`. The three servers use the same externally
observable contract with their native distribution strategies.

- [ws](https://github.com/websockets/ws) 8.23.4 iterates open peers in Node.
- [µWebSockets.js](https://github.com/uNetworking/uWebSockets.js) 20.72.0 uses its native topic publisher in Node.
- [Axum](https://docs.rs/axum/latest/axum/extract/struct.WebSocketUpgrade.html) 0.8.9 runs a release build with Tokio
  1.55.1 on one runtime thread, TCP_NODELAY, immediate flushing and a bounded broadcast queue.

Send at 60, 50, 10 and 5 messages per client per second for 2, 10, 50 and 100 clients respectively, matching the default
60-per-tab and 500-per-room envelope. Warm up for one second and measure for five. At 100 clients this means 49,500
recipient deliveries per second. Validate sender exclusion, unique sequence per recipient, payload length and matching
end markers. This deliberately bypasses the room's merging of successive positions.

| Participants | Server         | p50 ms | p95 ms | p99 ms | Worst p95 ms | Peak MiB |
| -----------: | -------------- | -----: | -----: | -----: | -----------: | -------: |
|            2 | ws             |   0.34 |   0.54 |   0.88 |         1.11 |     73.6 |
|            2 | µWebSockets.js |   0.25 |   0.35 |   0.67 |         0.54 |     69.1 |
|            2 | Axum           |   0.27 |   0.40 |   0.59 |         0.45 |        6 |
|           10 | ws             |   0.12 |   0.22 |   0.48 |         0.29 |     73.8 |
|           10 | µWebSockets.js |   0.11 |   0.20 |   0.36 |         0.23 |     69.3 |
|           10 | Axum           |   0.13 |   0.22 |   0.36 |         2.46 |      7.1 |
|           50 | ws             |   0.28 |   0.63 |   0.90 |         1.06 |     78.5 |
|           50 | µWebSockets.js |   0.22 |   0.44 |   0.72 |         0.47 |     69.3 |
|           50 | Axum           |   0.34 |   0.74 |   1.13 |         0.87 |     12.4 |
|          100 | ws             |   0.47 |   1.10 |   1.73 |         1.52 |     81.6 |
|          100 | µWebSockets.js |   0.37 |   0.72 |   0.95 |         0.84 |     69.4 |
|          100 | Axum           |   0.74 |   2.04 |   3.67 |         2.38 |     19.2 |

All 3,537,900 expected recipient messages arrived exactly once across 36 measured runs. There were 34 deliveries over 30
ms. The first 10-client Axum run had 11.58 ms sender scheduling drift at p95. Its delivery p95 was 2.46 ms, versus 0.19
and 0.22 ms in the repeats. We kept it. An earlier short pilot using ordinary timer sleeps produced bursty input,
including a 341 ms p95 for ws at 100 clients. It motivated event-loop pacing and reporting drift for all candidates.
Pilot results are excluded from the comparison.

The native publisher had the lowest median p95 at 100 participants. Axum used the least peak process memory. Axum's
broadcast queue, single-thread runtime and per-frame flush are one implementation. The test does not isolate language
cost. The [Blood project](https://github.com/anomalyco/blood) describes the language as early pre-alpha. Its installed
HTTP package supplied frame and upgrade utilities. Writing a new socket scheduler around them would measure custom
server code. It is outside the ready-made candidate comparison and has no timing here.

## Shared document servers

[Hocuspocus](https://github.com/ueberdosis/hocuspocus) 4.11.0 and [Y-Sweet](https://github.com/jamsocket/y-sweet) 0.9.1
run their own protocols with matching provider packages and Yjs 13.6.33. These are end-to-end provider tests. Comparing
their timings with binary relay timings would conflate different work.

Each client has an independent Y.Doc and socket. Wait for initial synchronization, insert and delete a prefix and check
every copy. Warm up with 20 changes. Two writers alternate at 50 ms intervals, each producing 10 edits per second. Each
of the 100 measured transactions inserts a character into a shared text and a unique marker in a shared map. Measure to
the remote observer, excluding the writer. Validate the entire text and map on every client and a new late joiner. The
test covers live in-memory delivery, including the SDK and observer overhead. It does not measure a disk commit,
recovery after process loss, offline reconciliation or conflicts between partitioned peers. The Y-Sweet client logged
repeated connect-loop warnings around shutdown. Run each document trial in a new client process and investigate shutdown
and reconnection behavior before adoption.

| Participants | Server     | p50 ms | p95 ms | p99 ms | Worst p95 ms | Peak MiB |
| -----------: | ---------- | -----: | -----: | -----: | -----------: | -------: |
|            2 | Hocuspocus |   1.56 |   2.09 |   2.46 |         2.40 |     65.2 |
|            2 | Y-Sweet    |   0.82 |   1.03 |   1.13 |         1.87 |     11.3 |
|           10 | Hocuspocus |   1.63 |   2.49 |   3.28 |         2.86 |     65.7 |
|           10 | Y-Sweet    |   0.89 |   1.45 |   1.91 |         1.82 |       12 |
|           50 | Hocuspocus |   2.32 |   3.48 |   4.41 |         3.97 |     70.1 |
|           50 | Y-Sweet    |   1.53 |   2.51 |   3.03 |         2.69 |     13.2 |
|          100 | Hocuspocus |   3.00 |   5.02 |   6.34 |         5.99 |     74.5 |
|          100 | Y-Sweet    |   2.47 |   4.44 |   5.52 |         4.94 |     16.7 |

All 94,800 remote transaction observations arrived across 24 trials, with matching document content on every participant
and the late joiner. Y-Sweet had the lower median p95 at each size. Hocuspocus exposes
[authentication and storage hooks](https://tiptap.dev/docs/hocuspocus/server/hooks), with a
[provider-specific protocol](https://tiptap.dev/docs/hocuspocus/provider/overview). Y-Sweet requires assessment of its
storage model, receipts and operational lifecycle against each provider. Neither result proves support for our access
revocation, permanent saves, participant identity or multi-instance guarantees.

## Existing Presence protocol

Attach the [compiled Presence room](../../packages/features/presence/src/room.ts) to each Node server in memory and use
separate simulated signed-in identities. Exercise ticket issuance and redemption, message validation, rate budgeting,
coalescing, JSON encoding and recipient decoding. No Redis or managed hub is on this path. Enable cursors throughout the
test. [Better Pages](../../demos/better-pages/src/roomRules.ts) normally suppresses them above 25 connections, so the
larger cases stress the general feature beyond the demo's policy.

Send 30, 30, 8 and 4 positions per participant per second respectively. Warm up for one second and measure for three.
Ignore self entries in mixed batches. Count recipient position changes separately from WebSocket frames. Test for
unexpected cross-room values, duplicate or reversed sequences, closed sockets and missing final positions. Replacing a
stale cursor before broadcast is allowed. Report missing intermediate positions separately from failures.

| Participants | Server         | p50 ms | p95 ms | p99 ms | Worst p95 ms | Frames |
| -----------: | -------------- | -----: | -----: | -----: | -----------: | -----: |
|            2 | ws             |   0.63 |   1.06 |   1.31 |         1.08 |    180 |
|            2 | µWebSockets.js |   0.57 |   0.79 |   1.14 |         0.97 |    180 |
|           10 | ws             |   7.18 |  14.10 |  16.24 |        14.16 |   1879 |
|           10 | µWebSockets.js |   7.19 |  14.19 |  16.34 |        15.20 |   1858 |
|           50 | ws             |  25.57 |  48.07 |  49.23 |        48.28 |   3049 |
|           50 | µWebSockets.js |  25.71 |  48.19 |  49.66 |        48.26 |   3049 |
|          100 | ws             |  25.86 |  48.31 |  50.42 |        49.20 |   6099 |
|          100 | µWebSockets.js |  25.97 |  48.42 |  50.80 |        48.48 |   6099 |

Frames count received socket messages per measured run including the last flush. One message can carry many positions.
All tested final and intermediate positions arrived. Axum does not run the TypeScript room engine. The raw Rust result
cannot stand in for this test.

[The existing batching calculation](../../packages/features/presence/src/limits.ts) takes the smaller of 50 ms and the
per-person send interval minus 5 ms. In a large room the 50 ms cap dominates. A separate trial changes only the cap to 8
ms in the disposable host's memory. Application code and live deployments were unchanged.

### An 8 ms cap in the test host

| Participants | Server         | p50 ms | p95 ms | p99 ms | Worst p95 ms | Frames |
| -----------: | -------------- | -----: | -----: | -----: | -----------: | -----: |
|           50 | ws             |   3.85 |   8.44 |   9.09 |         8.47 |  16099 |
|           50 | µWebSockets.js |   3.49 |   8.23 |   8.51 |         8.35 |  16099 |
|          100 | ws             |   4.53 |   9.01 |   9.84 |         9.19 |  31899 |
|          100 | µWebSockets.js |   4.13 |   8.63 |   9.26 |         8.77 |  31799 |

At 100 participants, adjusting the cap saved about 39 ms at p95 with both libraries. It used roughly 5.2 times the
delivered frame count, with the same number of delivered positions. No measured case lost a final position. Test an
adaptive cap against bandwidth, CPU and battery budgets before changing the product default. The result leaves less than
22 ms of a 30 ms goal for network, client processing and rendering in this example. It does not establish a WAN or
device-level guarantee.

## Eight independent rooms

Distribute 200 connections across eight 25-person rooms on one or four Node ws processes. Each participant sends 16
updates per second. Assign complete rooms to processes by the room number modulo the process count. The client connects
directly to the assigned process. The same generator drives both cases. There is no cross-host network, ownership
directory, relay between processes, live migration or shared durable state in this experiment.

| Processes | Rooms per process | Incoming updates/s per process | p50 ms | p95 ms | p99 ms | Sum of process peaks, MiB |
| --------: | ----------------: | -----------------------------: | -----: | -----: | -----: | ------------------------: |
|         1 |                 8 |                          3,200 |  23.51 |  43.66 |  45.68 |                      66.2 |
|         4 |                 2 |                            800 |  23.33 |  43.30 |  45.98 |                     246.0 |

All 1,382,400 expected recipient observations arrived without cross-room messages or missing final positions.
Partitioning divided the input load while adding process memory. Both runs used the default batching cap and neither
reached a capacity boundary. This demonstrates room isolation and fixed placement, not a fourfold capacity increase or
production failover. See [scaling](scaling.md) for the tests needed on each provider.

## What this experiment establishes

Use ws as a baseline to exercise the Node host. The [dedicated server study](self-hosting.md) measures multithreaded
Rust and four Node processes with Yjs updates. Require identical room semantics, permissions and receipt tests before
adopting a production host. A Rust server must run the app's dynamic TypeScript access and metadata rules through a
defined binding, or accept a validated policy from the app. Calling back to Node for every cursor could undo the benefit
of native fan-out.

Next compare small and large documents, edits mixed with cursor traffic, authorization, slow receivers, durable
acknowledgments, memory under long steady loads, replica churn and two-device input-to-render latency. Include the
deployed managed routes at matched regions and rates. A candidate must pass correctness, privacy, recovery and
resource-cost checks before adoption. No benchmark here justifies replacing live infrastructure.
