# Single-server Collaboration measurements

The [Rust room server](../../servers/collaboration/README.md) handled record admission, presence and durable document
edits in one process. The clients used PostgreSQL-backed rooms through the room server. This measured the implemented
protocol. The [earlier relay experiments](self-hosting.md) measured different cursor sizes, connection setup and save
semantics. Their timings cannot predict the cost of a durable edit.

## What the numbers mean

- The server ran as a Linux release build with four Tokio worker threads, a four-CPU quota and a 4 GiB limit. The
  separate Node 26.15.1 driver had a fourteen-CPU quota and 16 GiB limit. It used ws 8.23.4 and Yjs 13.6.33 over real
  loopback WebSockets. PostgreSQL 17 used a separate container with a temporary in-memory data volume. The tests
  exercise transactions and process restarts. They do not measure durable disk latency or power-loss recovery.
- One connection represented one participant in its room. Each room opened a 32 KiB text document. Setup, admission,
  one-use tickets, the first snapshot and the subsequent verification reads fall outside the timed interval. Each row
  represents a five-second stream plus drain. This is a short test on a shared workstation, without TLS, a reverse
  proxy, rendering, a cloud network or an editor.
- In the spread and burst cases, 10% of rooms had two writers producing two edits and ten cursor updates per second
  **per active room**. The writers edited independent positions. Spread starts edits at different points in each
  half-second. Burst concentrates them in the first 83 ms. Busy keeps the spread timing and activates every room. The
  crowded room had ten senders producing ten edits and forty cursor updates per second in total.
- Cursor and edit times run from socket send to the peer's message handler. A peer receives an edit only after a
  successful database commit. Save time ends when the sender receives the receipt. The driver checks message counts,
  sender exclusion, unique sequence numbers and exact edit payloads. A fresh subscriber verifies the revision and
  decoded Yjs text in each writing room.
- The p95 timings use nearest rank in milliseconds. Memory is the peak server cgroup sample during the stream, in MiB,
  including kernel charges and allocations reused across trials. The driver, database and memory used by a real editor
  are separate. Server and PostgreSQL shares of host CPU can vary between runs.

## Results after workspace verification

| Trial | Connections | Per room | Active rooms | Pattern        | Cursor p95 | Peer edit p95 | Save p95 | Peak MiB |
| ----: | ----------: | -------: | -----------: | -------------- | ---------: | ------------: | -------: | -------: |
|    90 |       1,000 |    1,000 |            1 | crowd          |      41.11 |         48.42 |    39.23 |       69 |
|    91 |      10,000 |        5 |          200 | spread         |       1.25 |          3.38 |     3.40 |      572 |
|    92 |      10,000 |       25 |          400 | busy           |      93.95 |        565.83 |   565.19 |      799 |
|    93 |      50,000 |       25 |          200 | burst          |       2.03 |         33.77 |    33.27 |    2,323 |
|    94 |      50,000 |        5 |        1,000 | spread         |       3.95 |         34.21 |    34.31 |    2,866 |
|    95 |      50,000 |        5 |        1,000 | burst          |      14.34 |        394.55 |   394.53 |    2,967 |
|    96 |       1,000 |    1,000 |            1 | crowd-parallel |      10.34 |         12.78 |     3.99 |    2,749 |
|    97 |       1,000 |    1,000 |            1 | crowd-parallel |      11.56 |         13.13 |     3.24 |    2,749 |
|    98 |       1,000 |    1,000 |            1 | crowd-parallel |      12.47 |         16.65 |     5.80 |    2,746 |

Trial 90 used one driver thread for all 1,000 clients in one room. Its sender started 25.52 ms late at p95. Trials 96–98
used one thread for ten senders and ten threads for the other 990 participants. Sender drift fell to 0.21 ms or less at
p95. The median of those three p95s was 11.56 ms for cursors, 13.13 ms for peer edits and 3.99 ms for receipts. Each run
verified 199,800 cursor deliveries and 49,950 peer edits. These trials followed the 50,000-socket tests in the same
process. The cgroup still accounted for roughly 2.7 GiB, compared with 69 MiB when the crowded room ran first. Memory
reclamation after a high-water mark needs a longer idle test.

At 50,000 connections in groups of five, both trials generated 10,000 saves, 40,000 peer edit deliveries and 200,000
cursor deliveries. Spreading the same edits through each half-second gave a peer edit p95 of 34.21 ms. Sending them in
bursts raised it to 394.55 ms. Median peer edit latency rose from 1.29 ms to 190.60 ms. The burst exhausted much of the
available server CPU. Connection count alone is a poor guide to capacity.

Each of those trials carried 1,364,000 application bytes into the server and 5,986,000 out. The outbound total includes
save receipts. The first cursor movement includes its anchor. Subsequent moves cost 15 bytes before the sender ID,
WebSocket framing and transport overhead.

The busy trial generated fewer writes but more deliveries. Its 400 rooms produced 800 commits and 115,200 peer
deliveries per second in total. The server averaged 3.93 of its four CPU cores. This run missed the 30 ms goal for both
cursors and edits. Investigate delivery costs and database queueing under load before adding hosts.

## Variation under competing load

The last two profiles also ran while repository verification was using the workstation. With 50,000 connections in
groups of five, the spread trial measured 227 ms cursor p95 and 3,683 ms peer edit p95. The burst trial measured 98 ms
and 2,919 ms respectively. These are separate observations under uncontrolled contention. They show why the quieter
numbers should not be treated as service guarantees. In a separate solo-room trial with 10,000 connections, 1,000 rooms
writing and no peers, the save p95 was 3.72 ms.

## Reliability and limits

On both SQLite and PostgreSQL the live tests exercised conditional room deletion, one-use tickets, concurrent edits,
metadata validation, late joins, reconnects, read-only access and replaying an identical server job. Two writers crossed
the checkpoint boundary at 256 edits. After 264 edits, the test forced a new room load and verified the text, map, array
and revision. A new writer committed revision 265. A second organization using the same subject ID stayed at revision
zero. In separate forced process stops after a receipt, retrying the same prepared operation returned revision one. The
next distinct operation returned revision two.

During development, an early driver precomputed an edit that depended on another writer's missing change and hit the
repair path. The final load profiles give each writer an independent edit history. A restart test once opened the
benchmark database during a write. PostgreSQL detected a deadlock with an index creation and the trial lost a socket.
Standalone servers take an exclusive startup lock. A second standalone process against either active store failed to
start. These measurements used a fresh dedicated database. Failed trials have no success timing.

These tests cover a single owner. They establish neither a per-room attendance limit nor a capacity guarantee. The
largest room tested here had 1,000 people. The 50,000 figure in the other rows counts **connections across rooms**. Long
runs on persistent storage, high fan-out, sustained queue pressure, broad randomized CRDT interoperability tests and
cross-host failover remain release work. See [replica measurements and configuration](replicas.md) for the PostgreSQL
cluster tests.
