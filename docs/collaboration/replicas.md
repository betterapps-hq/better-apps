# Scaling the Collaboration server

## Better Pages release check

The January 1 repeat used the three workloads below, one five-second run per cell, with the room server, driver and
PostgreSQL on one Docker host. Each replica had four CPUs and 4 GiB. Cursor and edit measure receipt by another client.
Saved measures the writer's receipt. A fresh reader checked each active room, for 3,000 successful snapshot checks
across the nine trials.

| Workload | Connections | Rooms | Active rooms | Replicas | Cursor p95 (ms) | Edit p95 (ms) | Saved p95 (ms) |
| -------- | ----------: | ----: | -----------: | -------: | --------------: | ------------: | -------------: |
| Spread   |      10,000 | 2,000 |          200 |        1 |           0.473 |         1.967 |          1.851 |
| Spread   |      10,000 | 2,000 |          200 |        2 |           0.710 |         3.031 |          2.978 |
| Spread   |      10,000 | 2,000 |          200 |        4 |           2.342 |         6.855 |          6.807 |
| Busy     |      10,000 |   400 |          400 |        1 |          22.392 |        78.591 |         95.442 |
| Busy     |      10,000 |   400 |          400 |        2 |           1.455 |         3.409 |          3.239 |
| Busy     |      10,000 |   400 |          400 |        4 |          10.982 |        16.095 |         15.491 |
| Burst    |      20,000 | 4,000 |          400 |        1 |           0.565 |        42.581 |         41.658 |
| Burst    |      20,000 | 4,000 |          400 |        2 |           0.807 |         6.660 |          6.628 |
| Burst    |      20,000 | 4,000 |          400 |        4 |           1.038 |        12.978 |         13.457 |

Two replicas reduced edit delays under the busy and burst workloads. Four shared the same host and ran slower in this
repeat. These short runs cannot establish sustained capacity or predict internet latency. See the
[deployed app measurements](better-pages.md) for the two-client checks.

## Replica configuration

[Run a standalone server or a PostgreSQL cluster](../../servers/collaboration/README.md). Decide how much latency,
throughput and spare capacity the deployment needs. The server samples demand and recommends a replica count. A
self-hosted deployment controller decides when to start or stop processes. Starting and stopping replicas changes
ownership automatically. No cloud credentials or Redis service are required.

## Managed releases

The AWS and Azure providers give each Collaboration image a release identity. The
[Node runtime](../../packages/adapters/provider-node/src/collaboration.ts) starts the room server and relays private
traffic over mutually authenticated TLS on TCP port 8092. The Rust listener and outbound dialer stay on loopback. Keep
port 8092 private. The app's `/healthz` checks the room listener, which starts serving after the server has checked live
peers and loaded its PostgreSQL ownership table. A standalone process with an exclusive lock cannot participate. Stop it
before converting a standalone installation.

[Placement](../../servers/collaboration/src/room/rollout.rs) distinguishes a release from a change in capacity. Starting
extra copies of the same release can redistribute rooms. A partial wave of replacements can forward connections to the
existing owners. When an owner leaves, a spare takes its partitions together. Once a whole replacement fleet is present,
a gateway receiving an authorized WebSocket can take one predecessor's share before shutdown. A transaction changes the
owner and increments the term. Stale writes fail the same checks as during ordinary scaling. If the replacement
disappears, a surviving gateway can take over on lease release or expiry. Clients reconnect automatically and retry
pending edits. Moving a gateway and an owner at different times can cause two reconnects.

With four active replicas, two replacements can warm up while all four keep serving. Removing two old replicas leaves
four owners. Repeat for the other two. The platform determines the batch size. AWS allows up to twice the desired count
and keeps the minimum healthy count at 100%. Updating the service leaves its desired count under operator or autoscaler
control. The provider does not install an ECS autoscaling policy. Azure uses single-revision traffic switching and
retains the app's scale settings. Without a custom rule, the template targets 100 concurrent HTTP requests per replica.
Neither platform reads the private `/scaling` report automatically.

Allow for both revisions in the PostgreSQL connection budget. Each replica holds a session for the ownership lock, uses
a pool for documents, and can open separate pools for application data. Include scheduled jobs and leave room for
database administration. Check connection failures, CPU and memory during overlap before increasing replica limits. A
healthy HTTP response alone cannot establish capacity under load.

## Set the targets

Set `COLLAB_SCALING` to a JSON object in every server process. Omit fields to use these defaults. A partial override can
change the latency target without changing the capacity settings.

```json
{
  "minReplicas": 1,
  "maxReplicas": 16,
  "partitions": 256,
  "refreshIntervalMs": 500,
  "connectionsPerReplica": 10000,
  "roomsPerReplica": 4000,
  "editsPerSecond": 500,
  "deliveriesPerSecond": 50000,
  "editP95Ms": 30,
  "presenceP95Ms": 5,
  "scaleOutSeconds": 10,
  "scaleInSeconds": 300,
  "scaleInPercent": 60
}
```

Use positive integers. The minimum must fit the maximum. The maximum must fit the partition count, up to 65,536. Choose
the partition count before first use. The database rejects a different count on restart. All live replicas must agree on
the policy. To change the other settings, stop all replicas, let their registrations expire and restart with the same
new configuration. Unknown keys and invalid ranges fail startup.

By default, each replica renews its lease, checks room ownership and samples load every 500 ms. Set `refreshIntervalMs`
to 1000 to halve the frequency of coordination queries. This can lengthen the
[pause when a room moves](#what-users-see-when-a-room-moves). Edit and delivery budgets remain rates per second. The
scale-out and scale-in timers use elapsed time.

The connection budget counts external sockets on the gateway. The room budget counts resident rooms on the owner. The
edit budget counts newly committed changes per second. Deliveries count outgoing application messages enqueued at the
owner, including presence, control messages and document frames, once per intended recipient. These budgets are scaling
signals. The app decides who may join a room.

Edit time starts when a complete change enters the owner's queue and ends after the commit. Presence time covers
processing a complete presence message, including metadata validation and dispatch to outbound queues. Each replica
counts observations above the specified millisecond target. A sample misses p95 when more than 5% exceed the target.
These measurements exclude the network, gateway forwarding, client work and painting. To target 30 ms on screen, measure
those costs on real devices and allocate only the remaining time to the server.

## Read the recommendation

Request `GET /scaling` from one replica with the same bearer authorization as the other administrative resources. It
returns `rules`, `currentReplicas`, `desiredReplicas`, `atLimit`, `pressure`, `sustainedSeconds` and a `samples` array.
Each cluster sample identifies its replica by private address. Samples include the current connection and room counts,
edit and delivery rates, and `total` and `late` counts for edits and presence. The refresh interval sets the sample
window. Different replicas can see adjacent windows. Keep a single deployment controller and use one consistent source
for recommendations.

- A missed latency target or an exceeded per-replica budget starts the scale-out timer. Sustained pressure requests at
  least one additional replica and enough replicas for the largest aggregate demand divided by its budget, rounded up.
  The configured minimum applies immediately. Scale-out recommendations stop at the maximum.
- To request one fewer replica, every budget must fit on the remaining fleet at `scaleInPercent` of capacity, every
  current replica must also be within that percentage and the latency targets must hold. Set the percentage from 1
  through 99. The quiet interval must exceed the scale-out interval. A change in fleet size restarts the timers.
- A maximum is a ceiling on additions. If more processes are already running, the server still requires quiet intervals
  to recommend removals. Monitor the database, host memory, CPU and client latency separately. A hot document, slow
  validator or saturated database may need attention even with spare gateways.

## Ownership and recovery

Hash the full room key with SHA-256, interpret the first four bytes as a big-endian unsigned integer and take the
remainder modulo `partitions`. PostgreSQL records one owner and increasing term per partition. Rendezvous hashing moves
partitions on membership changes. It does not move a busy document merely because its traffic increased. Closed rooms
require no periodic lookup. Gateways cache the route table, and multiplex remote sessions over one private TCP
connection per gateway and owner pair. The owner sends a cursor or document change once per interested gateway with its
authorized recipients.

Each process renews a ten-second database lease on each refresh. All partitions it owns share that expiry. A failed
renewal stops the process. Each durable change checks the partition owner, term and expiry while holding a shared lock
on that partition. A handoff takes a conflicting lock. The guard, writer sequence and revision must also match. Access
fences contact live replicas before returning success. Retry the same operation if a peer is unavailable.

On a membership change, affected clients reconnect with fresh tickets. A new owner reloads the document, and the client
retries pending batches with their original IDs. Presence returns as participants reconnect. Abrupt loss may take the
lease interval plus refresh and reconnect time. No database or regional failover is provided. Use a single server with
SQLite. Only PostgreSQL can act on recommendations above one.

See [capacity test design](scaling.md) and [single-server workloads](single-server.md).

## What users see when a room moves

The [client's visual grace period](../../packages/features/collaboration/README.md#reconnecting-without-flicker) keeps
avatars and the last known cursors visible for up to two seconds. Movement and remote text can still pause. A fresh
cursor replaces the held position. The UI can show a warning after two seconds if the connection remains down.

We tested 14 pairs of scale-outs from one to two servers using the same client and server builds on a local host. Each
cluster had its own PostgreSQL database. At both refresh intervals, 40 rooms per round had a writer submitting one
character every 100 ms and a cursor every 40 ms, plus a second client watching through the original gateway. The timing
of the new server's arrival varied across rounds. We checked ownership terms before and after each addition and counted
only rooms whose terms changed. The clusters assigned partitions independently.

Each room contributes its **longest delay during the transition** to each row. The columns summarize those room values
in milliseconds. Text delay starts when the writer types and ends when the reader receives the revision. The cursor gap
includes the normal 40 ms between positions. Save delay ends when the writer receives confirmation.

| Refresh  | Rooms moved | User experience                    | Median (ms) | p95 (ms) | Worst (ms) |
| -------- | ----------: | ---------------------------------- | ----------: | -------: | ---------: |
| 1,000 ms |         275 | Remote text delay                  |         737 |      975 |      1,042 |
| 500 ms   |         296 | Remote text delay                  |         418 |      728 |        885 |
| 1,000 ms |         275 | Gap between fresh cursor positions |         657 |      962 |      1,060 |
| 500 ms   |         296 | Gap between fresh cursor positions |         397 |      705 |        855 |
| 1,000 ms |         275 | Save delay                         |         723 |      966 |      1,042 |
| 500 ms   |         296 | Save delay                         |         403 |      704 |        886 |

The 500 ms refresh reduced median text delay by 319 ms (43%) and p95 by 247 ms (25%). It had the lower median in 11 of
the 14 pairs. Rooms in a round shared a single scale-out event, so the timing of that event matters. In a separate
30.2-second idle sample with one replica per cluster, PostgreSQL recorded 60 committed transactions at 500 ms and 31 at
1,000 ms. The faster setting cost about one additional transaction per second on the idle server.

All 571 moved rooms finished with matching text and revisions. The writers entered 2,447 characters during reconnects.
No edit was rejected. No reader lost the displayed avatar or cursor, and neither client signaled a reconnection warning.
The test measured headless client notifications on local networking. A separate browser check with simulated outages
retained the cursor through a 618 ms reconnect and displayed a warning at 2,005 ms during a three-second outage. The
results apply to these workloads and exclude WAN latency and rendering time.

## Local replica measurements

Each replica had four CPUs, a 4 GiB memory limit, four Tokio socket workers and two document workers sharing that CPU
quota. The release binary, PostgreSQL 17 and Node 26 load generator ran in separate Linux containers on one machine.
PostgreSQL used a temporary memory volume. The driver had twelve CPUs and 14 GiB. This measures local processing,
database transactions and loopback transport. It excludes TLS, disk persistence, network distance and rendering.

Each five-second stream started after setup. Every open room had a 32 KiB Yjs document. An active room sent ten cursor
updates and two edits per second across two writers. The driver spread connections across gateways and redeemed tickets
on a different gateway whenever possible. It checked each recipient, edit bytes, receipt count and the text and revision
read by a new subscriber in every writing room.

- **Spread** used five people per room. One room in ten was active. Writes were staggered over each half second.
- **Busy** used 25 people per room and all 400 rooms wrote. That generated 96,000 cursor deliveries and 19,200 peer edit
  deliveries per second.
- **Burst** used five people per room and 400 writing rooms. The same 800 edits per second as the busy case arrived in
  two synchronized waves, each about 83 ms wide.

Times are p95 milliseconds from sending a WebSocket frame to receiving a cursor, a committed peer edit or the sender's
save receipt. Driver delay is how late the generator started sending, measured separately. Each row is one short run.
The last load in each fleet held demand at 5,000 sockets per replica. Memory shows the peak sampled MiB per process
during the stream, including kernel charges and allocator retention from previous loads in that fleet.

| Trial | Replicas | Sockets | Load   | Cursor | Peer edit |    Save | Driver delay | MiB per process       |
| ----: | -------: | ------: | ------ | -----: | --------: | ------: | -----------: | --------------------- |
|    31 |        1 |  10,000 | spread |  1.040 |     3.510 |   3.175 |        0.155 | 605                   |
|    41 |        2 |  10,000 | spread |  1.126 |     3.676 |   3.664 |        0.116 | 338 / 330             |
|    51 |        4 |  10,000 | spread |  0.883 |     3.108 |   3.071 |        0.055 | 183 / 180 / 176 / 188 |
|    32 |        1 |  10,000 | busy   | 85.017 |   139.287 | 152.632 |        0.283 | 748                   |
|    42 |        2 |  10,000 | busy   | 21.768 |    24.029 |  23.572 |        4.461 | 378 / 381             |
|    52 |        4 |  10,000 | busy   |  4.808 |     9.058 |   8.547 |        1.065 | 187 / 187 / 176 / 186 |
|    33 |        1 |  20,000 | burst  |  1.717 |    73.195 |  73.141 |        0.361 | 1208                  |
|    43 |        2 |  20,000 | burst  |  1.013 |    77.507 |  77.045 |        0.132 | 650 / 654             |
|    53 |        4 |  20,000 | burst  |  0.937 |    18.956 |  18.996 |        0.094 | 346 / 345 / 336 / 354 |
|    34 |        1 |   5,000 | spread |  0.721 |     3.018 |   2.833 |        0.047 | 1151                  |
|    44 |        2 |  10,000 | spread |  0.855 |     2.662 |   2.667 |        0.069 | 631 / 635             |
|    54 |        4 |  20,000 | spread |  2.071 |     5.317 |   5.247 |        0.190 | 363 / 370 / 358 / 384 |

Across the twelve trials the driver counted 1,940,000 cursor deliveries, 388,000 peer edit deliveries and 37,000 sender
receipts. All 3,700 fresh document reads matched. The one-replica busy case averaged 3.81 CPUs. With two replicas, the
busy case used 3.14 and 3.06 CPUs. Four used about 1.9 CPUs each. Extra capacity reduced queuing in that case and
increased total CPU use. The busy trial on two replicas had 4.461 ms of sender delay at p95, which changes the timing of
the offered traffic.

At a 30 ms local p95 target, one replica handled the 10,000-socket spread case, two handled the busy case and four
handled the burst case. Edit p99 during bursts on four replicas was 32.132 ms. These runs do not establish a production
limit or a 30 ms end-to-end guarantee. Benchmark the expected room sizes, write timing, storage and network before
setting a deployment budget.

## Membership and recovery tests

The client test kept an editor and a reader in each of 24 rooms. It ran one replica, grew to two, grew to four and then
returned to one. All 24 rooms rebuilt their rosters and verified a new revision and the cumulative text after each
change. The original 48 connections produced 144 admissions including reconnects. This exercise checked recovery after a
change. It did not measure uninterrupted editing through a handoff.

A separate two-replica test used a two-connection budget, two seconds of pressure and five seconds of quiet. Six
connections produced a recommendation of three replicas. One remaining connection produced a recommendation of one. The
driver then killed the remote owner after a save and replayed the same writer and sequence on its successor. The retry
returned revision one and a fresh reader saw exactly one copy. The recovery probe took 9.75 seconds from the start of
polling after the kill. The storage tests also rejected expired and superseded terms and exercised a second replica
starting while a write lock was held.

## Standalone server checks

The standalone server caches the committed state vector and reuses a live Yrs document during editing. Failed validation
or an uncertain commit discards the working document. Recipients share encoded edit frames. Document jobs run on
separate Tokio workers under the same four-CPU quota as the sockets.

For these paired checks both executables ran with clustering disabled. Each cell lists the original executable first and
the tested build second. Setup includes room creation, admission and opening the document for every participant. The
additional 15,000-socket case used 600 active rooms with 25 people each. Each stream lasted five seconds.

| Trials  | Sockets | Load   |     Setup ms |     Cursor p95 ms |   Peer edit p95 ms |
| ------- | ------: | ------ | -----------: | ----------------: | -----------------: |
| 64 / 61 |  10,000 | spread |  5813 / 4955 |     0.436 / 0.474 |      1.592 / 1.921 |
| 65 / 62 |  10,000 | busy   |  4832 / 4433 |    7.049 / 22.517 |    50.444 / 57.944 |
| 66 / 63 |  20,000 | burst  | 10448 / 9767 |     0.895 / 0.531 |    21.251 / 14.818 |
| 71 / 72 |  15,000 | busy   |  7256 / 6224 | 149.166 / 227.104 | 1869.960 / 245.324 |

Setup was faster in all four pairs. At 10,000 sockets both spread and busy edit p95 rose, while the burst case at 20,000
sockets improved. In the 15,000-socket busy run the original server consumed the full four CPUs. Separate document
workers reduced edit queuing, but cursor delivery slowed. Both missed 30 ms. Size for the busier of the document and
delivery paths. The same socket count can require very different capacity.

The standalone runs and the replica sweep took place at different times on a shared machine. Earlier original binary
runs in the 10,000-socket busy case measured peer edit p95 of 483 ms and 3,088 ms. Machine load varied substantially.
Use the timings as samples for choosing a test workload and repeat them on the target hosts.
