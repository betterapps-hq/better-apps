# Self-hosting Collaboration

**Engineering proposal and local measurements, January 1, 2027.** This experiment evaluates the room server in the
[Collaboration proposal](spec.md). It adds no deployable service, provider dependency or migration. The
[earlier relay benchmark](benchmark.md) tested a different workload and host.

## Which deployment gets simpler?

A portable server makes a single-host install simpler. A developer can run one process with a persistent volume, behind
the same TLS endpoint as the app. A single room host needs no cluster, shared message broker or Cloudflare account. The
app still owns identity, permissions and business actions.

For an app running entirely on Cloudflare, an external server creates another service to provision, protect, back up and
monitor. [Better Pages](../../demos/better-pages/hosted.md) uses a native room on Cloudflare. Its SQLite Durable Objects
implement the same client protocol as the portable server. The portable server measurements below apply only to Rust.

| App host                                    | Proposed room host                                                  | Durable document state                                              |
| ------------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------- |
| One machine                                 | One Axum process with Yrs, listening behind the app's reverse proxy | Local SQLite on a persistent volume with backups and restore checks |
| Cloudflare                                  | Worker and one Durable Object per room                              | SQLite in the Durable Object                                        |
| AWS or Azure                                | The same image on ECS Fargate or Container Apps                     | PostgreSQL with fenced ownership for multiple writers across rooms  |
| Any provider with an existing room endpoint | The customer's external WebSocket service                           | The endpoint owns the update log and receipt store                  |

In the external endpoint case the browser connects directly to that service. The app authenticates the user and issues a
short-lived room ticket scoped to the tenant, record, session and permitted signals. The service checks it locally,
rechecks sensitive operations, and honors membership changes, revocation and expiration. A custom TypeScript
authorization or disclosure rule requires a validated policy or an explicit call back to the app. Arbitrary app
callbacks cannot be translated to Rust automatically. Keep presence data ephemeral. Let clients discard stale cursor
positions. Acknowledge a document edit only after the durable transaction succeeds. The experiments below exercise
neither the admission path nor the durable transaction.

Use the same ownership, receipt and recovery rules as the [scaling plan](scaling.md). A single process with a local file
needs exclusive access during releases, a restart path and an acceptable outage window. A multi-replica install needs a
durable writer fence, owner routing, bounded queues and gateway fan-out. Valkey or Redis can carry transient
notifications. Cache loss must leave acknowledged changes recoverable. These are separate operating models even when
they use the same image.

For a Cloudflare application,
[Cloudflare Containers](https://developers.cloudflare.com/containers/configuration/scaling-and-routing/) associate each
container instance with a Durable Object. This removes the need for a custom room implementation inside the object,
while retaining that platform dependency. To avoid Durable Objects completely, select a separate host. A Cloudflare-only
install can instead reuse
[WebSocket hibernation](https://developers.cloudflare.com/durable-objects/best-practices/websockets/). The
[Cloudflare planner](../../packages/adapters/provider-cloudflare/src/plan.ts) binds a Presence room.
[Better Pages](../../demos/better-pages/src/text/pageRoom.ts) also has a separate page object. An external route would
serve both roles. The [implementation plan](implementation.md) starts with fresh rooms. Use an external endpoint and
omit room objects. A future native implementation could use one Collaboration binding. Neither option reads the
prototype stores.

## Can Rust serve our Yjs documents?

The experiment uses Yjs 13.6.33 in Node and [Yrs](https://docs.rs/yrs/latest/yrs/) 0.28.2 in a Linux release build with
`small-client` for the Yjs 13 client ID width. Two independent Yjs writers start with the same 32,888-byte update. They
concurrently modify XML text and marks, Unicode text, a shared map and plain text. Each round contains one transaction
per writer. A common replay stream includes the seed, 3,000 changes in reversed pairs and 30 repeated changes. Each
engine loads the same bytes and encodes the final state 100 times. Startup and reading the file are outside the replay
timer.

| Engine | Replay of the stream | One full snapshot | Snapshot bytes |
| ------ | -------------------: | ----------------: | -------------: |
| Yjs    |            567.06 ms |          2.483 ms |        128,830 |
| Yrs    |             15.03 ms |          0.560 ms |        128,830 |

Medians of six fresh processes per engine. Each snapshot timing is the mean of 100 encodes in one process. Yjs reopened
every result, compared XML, text, map entries and state vectors against the original writers, hydrated a seeded peer
using a state-vector diff, and reconciled another Unicode insertion. This is a favorable replay workload for Yrs. A
backend that stores opaque updates can avoid some of this work altogether. Replaying many small updates in a fresh
process includes runtime warm-up. This does not predict the latency of one edit or coverage of every document shape.
Test new application fixtures, deletions, anchor resolution, incompatible data and compaction before adoption.

## Live connection experiment

These are small, purpose-built relays for trusted test data. Node 26.15.1 uses ws 8.23.4 and Yjs. Axum 0.8.9 uses Tokio
1.55.1 and Yrs, compiled with Rust 1.99.1. Every server has the same 1 MiB input message limit. Each room loads a copy
of the seed and applies binary Yjs updates before forwarding them. Cursor frames pass through without coalescing. The
earlier [Presence batching tests](benchmark.md) cover a different path.

- Each test uses Linux containers in Docker Desktop on a 32-logical-CPU Ryzen AI Max+ Pro 395 workstation. The server
  group has a four-CPU quota and 4 GiB limit. The Node driver has a separate fourteen-CPU quota and 9 GiB limit. They
  share a loopback network isolated from the outside. Client connections are real TCP WebSockets. No cloud, TLS,
  authentication, reverse proxy, browser rendering, managed service or durable write is on the timed path.
- Each trial starts a fresh server process or group. The driver opens the sockets, waits 500 ms, samples idle memory,
  then starts sending after 200 ms. The timed stream includes cold code paths. Short runs last five seconds plus
  delivery drain. Report the median of three per-trial measurements. The longer run is a separate single sample for each
  engine. Trial order alternates within comparisons. The desktop and virtual machine are shared.
- A lightly active workload has 25 sockets per room. One in ten rooms is active. Two writers per active room together
  generate ten 128-byte cursor positions and two document updates per second. A busy workload uses the same rates with
  every room active. In the single crowded room, ten senders generate 40 positions and ten edits per second in total for
  1,000 connected clients. Everyone except the sender receives each message. Counts exclude one measurement socket per
  process.
- The driver checks room and sender identity, sequence uniqueness, exact document update payloads and total delivery
  counts excluding senders. A fresh connection per active room obtains a server-generated snapshot and compares its Yjs
  content and state vector with the reference after traffic stops. Latency is sender call to remote binary frame
  handling, timed on the same host. It excludes applying the update to every receiving document and painting the change.
- Memory uses the server container's Linux `memory.current` after delivery, before snapshot verification. It includes
  charged kernel memory and file pages, including a small test harness. Process RSS counts shared mappings more than
  once across processes. Adding process RSS can give a misleading comparison. The CPU column is total server CPU seconds
  from the pre-send reading through delivery, including queue drain. Under overload a five-second offer can take much
  longer to finish. The driver and late-join validation are excluded from the server CPU figures.
- The Node group assigns independent rooms to four processes by room ID. It avoids forwarding between processes. Rust
  uses one process with four Tokio workers unless marked otherwise. Distributing recipients of a single hot room across
  Node gateways would require its own experiment. Each Rust room uses a 128-entry broadcast channel. Slow receivers,
  disconnect recovery and queue overflow have no production policy in this harness.

### Ten percent of rooms active

| Clients | Server                   | Group MiB | CPU seconds | Cursor p95 ms | Edit p95 ms | Edit p99 ms |
| ------: | ------------------------ | --------: | ----------: | ------------: | ----------: | ----------: |
|   1,000 | Node, 1 process          |      63.5 |        0.19 |          1.13 |        1.48 |        2.81 |
|   1,000 | Rust, 4 workers, 128 KiB |     155.3 |        0.18 |          0.79 |        1.07 |        1.94 |
|   1,000 | Rust, 4 workers, 4 KiB   |      29.7 |        0.14 |          0.79 |        0.85 |        1.72 |
|   5,000 | Node, 1 process          |     125.7 |        0.76 |          0.93 |        1.22 |        1.91 |
|   5,000 | Rust, 4 workers, 4 KiB   |      75.3 |        0.63 |          0.63 |        0.69 |        1.53 |
|  10,000 | Node, 1 process          |     185.7 |        1.25 |          0.78 |        1.02 |        2.20 |
|  10,000 | Rust, 4 workers, 4 KiB   |     131.9 |        1.26 |          0.61 |        0.72 |        1.31 |
|  50,000 | Node, 1 process          |     542.7 |        5.05 |        163.62 |      168.67 |      269.10 |
|  50,000 | Node, 4 processes        |     781.9 |        6.90 |          0.99 |        1.32 |        3.19 |
|  50,000 | Rust, 4 workers, 4 KiB   |     586.5 |        7.17 |          0.76 |        0.91 |        1.51 |
|  50,000 | Rust, 4 workers, 1 KiB   |     439.9 |        7.00 |          0.79 |        0.95 |        1.64 |

[Axum's read buffer](https://docs.rs/axum/latest/axum/extract/struct.WebSocketUpgrade.html#method.read_buffer_size)
defaults to 128 KiB per connection. With 1,000 sockets the default consumed more memory than Node. Moving to a 4 KiB
initial buffer reduced measured group memory from 155 to 30 MiB. A 1 KiB buffer helped at high density. The timed
traffic uses small messages. Larger edits and full document uploads can require more allocations and reads.

At 50,000 sockets the 4 KiB Rust setup used more memory than one Node process. The single Node process queued work. Its
three edit p95 measurements ranged from 160 to 1,094 ms. Four Node processes reduced the median to 1.32 ms. Against this
configuration the 1 KiB Rust setup used 44% less group memory with similar CPU time for the offered load. Socket and
kernel memory are material. Neither a small-room RSS ratio nor these percentages predict cloud cost.

### Every room active

| Clients | Server                 | Group MiB | CPU seconds | Cursor p95 ms | Edit p95 ms | Edit p99 ms |
| ------: | ---------------------- | --------: | ----------: | ------------: | ----------: | ----------: |
|  10,000 | Node, 1 process        |     219.4 |        7.14 |       2215.36 |     2309.32 |     3655.80 |
|  10,000 | Rust, 1 worker, 4 KiB  |     135.5 |        6.31 |       1684.17 |     1727.93 |     2052.67 |
|  10,000 | Node, 4 processes      |     340.0 |       10.57 |          0.93 |        2.03 |        5.13 |
|  10,000 | Rust, 4 workers, 4 KiB |     136.4 |       11.44 |          0.62 |        0.74 |        1.69 |
|  10,000 | Rust, 4 workers, 1 KiB |     106.9 |       11.15 |          0.56 |        0.63 |        1.21 |

These 400 rooms generate 115,200 recipient messages per second. A single Rust worker and a single Node process both
queued messages. Four workers or processes made the largest difference in this workload. CPU totals include delayed
delivery. Low CPU totals with multi-second latency are poor evidence of usable capacity. The worst edit p95 of the three
four-process Node trials was 16.40 ms. The 1 KiB Rust trials ranged from 0.59 to 0.67 ms.

### One room with 1,000 clients

| Clients | Server                 | Group MiB | CPU seconds | Cursor p95 ms | Edit p95 ms | Edit p99 ms |
| ------: | ---------------------- | --------: | ----------: | ------------: | ----------: | ----------: |
|   1,000 | Node, 1 process        |      71.5 |        6.75 |       1960.48 |     2101.36 |     2517.23 |
|   1,000 | Rust, 4 workers, 4 KiB |      29.4 |        4.67 |          5.22 |        5.09 |        6.10 |

This workload offers 49,950 deliveries per second. The Rust broadcast loop can distribute recipients across workers. The
single Node process iterates the peer list. A room divided among multiple Node gateways was outside this test. The
result compares these concrete implementations. Neither implements selective subscriptions or app-specific throttling.
Better Pages normally disables cursors above 25 participants.

### One minute at 50,000 clients

| Clients | Server                 | Group MiB | CPU seconds | Cursor p95 ms | Edit p95 ms | Edit p99 ms |
| ------: | ---------------------- | --------: | ----------: | ------------: | ----------: | ----------: |
|  50,000 | Node, 4 processes      |     822.8 |       73.66 |          1.06 |        1.35 |        5.01 |
|  50,000 | Rust, 4 workers, 1 KiB |     454.5 |       81.38 |          0.74 |        0.80 |        1.29 |

Each server received 144,000 inputs and delivered 3,456,000 remote frames. End-of-run container memory was 44.8% lower
with the 1 KiB Rust configuration. It rose from 438.4 to 454.5 MiB across the minute, while four Node processes went
from 724.6 to 822.8 MiB. These are samples from one run each. The numbers include kernel allocations and reflect
different allocator and garbage collection behavior. They cannot establish a steady-state memory ceiling. Four Node
processes add operational work to assign whole rooms. Rust can share the same process across four workers.

Across all 56 successful network trials, the driver accounted for 21,076,740 expected remote deliveries and verified
9,202 fresh snapshots. A startup attempt failed when a previous server still held the test port. The harness waits for
the previous process to exit and reran the affected case. No samples from that startup error or the pilots are included.
The controls exercise implementation and buffer choices. The servers did not run a common production collaboration
engine, and we did not benchmark Cloudflare Durable Objects in this suite.

## Many small rooms

This [capacity experiment](scaling.md) holds 50,000 real WebSocket connections open and varies how many share one
document. Each client represents one person with one tab. Use the same Linux Axum and Yrs relay described above with
four Tokio workers, a 1 KiB read buffer and an independent 32,888-byte seed update loaded into every room. Every trial
starts a fresh server. Room counts exclude the measurement socket. The same four-CPU, 4 GiB server limit and separate
twelve-worker client driver apply throughout this comparison.

One in ten rooms sends two Yjs edits per second for five seconds. In shared rooms two writers also send ten cursor
frames per second in total, each 128 bytes. In a solo room one socket sends the fixture updates and no cursors. The
remaining rooms stay connected and quiet. Memory is the server cgroup's total including kernel charges, sampled after
setup and after the last sends and peer deliveries, before snapshot checks. Take the median of three runs at each
occupancy. Edit latency measures a binary frame reaching another client. A solo room has no peer latency.

| People per room | Open rooms | Writing rooms | After setup MiB | After traffic MiB | Median edit p95 ms | Worst edit p95 ms |
| --------------: | ---------: | ------------: | --------------: | ----------------: | -----------------: | ----------------: |
|               1 |     50,000 |         5,000 |         2,515.6 |           2,558.7 |                  — |                 — |
|               2 |     25,000 |         2,500 |         1,431.1 |           1,452.7 |               1.60 |             28.76 |
|               5 |     10,000 |         1,000 |           779.2 |             788.8 |               2.51 |             43.93 |
|              10 |      5,000 |           500 |           562.0 |             567.2 |               3.12 |             36.36 |
|              25 |      2,000 |           200 |           433.2 |             435.2 |               2.34 |              2.91 |

Across the 15 runs the harness sent 276,000 edits, checked all 2,844,000 expected peer deliveries and compared 27,600
fresh snapshots against Yjs reference state, one per writing room per run. In solo rooms the final check uses a fresh
connection after a short settle interval. Snapshots verify live state only. There is no durable store.

The same number of connections used roughly 4.5 times as much memory in solo rooms as in ten-person rooms. Even the
pre-traffic sample shows the cost of resident documents. The server eagerly loads every seed, retains each room for the
run and uses a broadcast channel and mutex per room. The proposed actor, lazy loading and eviction policy still need
measurement. Document sizes, editing history and decoder overhead all affect capacity.

The trials vary the amount of edit and forwarding work with occupancy. They cannot isolate the latency cost of a single
room. The first pass had latency spikes. Sender scheduling drift at p95 reached 9.39 ms in a ten-person trial and 374.02
ms in a solo trial. Latency starts at the actual send, so drift can bunch traffic and is excluded from the reported
delay. Reproduce sustained demand with independent generators and representative documents. These results do not
establish the 30 ms device target or a production connections-per-host limit.

## What affects the bill?

A lower working set is useful if it removes a replica, lets the host run more applications, or fits a smaller resource
allocation with adequate headroom. Both process count and the platform's minimum memory per CPU matter. Provision for
steady state, churn, release overlap and a replica failure. No cloud capacity target follows from these loopback tests.

These examples use 730 hours in a month and public USD list prices checked January 1, 2027. The metered items differ.
These are separate arithmetic examples. They exclude discounts, purchase commitments, support, taxes, managed hubs,
storage, databases, backups, ingress infrastructure, extra replicas and other charges unless explicitly included. No
account or invoice was queried.

| Example                                                                                                                                                                           | Monthly implication                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Fargate Linux x86 in Ohio](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonECS/current/us-east-2/index.csv)                                                        | $0.04048 per vCPU-hour plus $0.004445 per GB-hour. A GB removed from a single always-on task saves $3.24 if the smaller size is supported. [Four vCPUs require at least 8 GB](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/task-cpu-memory-error.html). At that floor, either server costs $144.16 for compute.                                                                                                                            |
| [Azure Container Apps, West US](https://prices.azure.com/api/retail/prices?%24filter=armRegionName%20eq%20%27westus%27%20and%20serviceName%20eq%20%27Azure%20Container%20Apps%27) | Active Consumption list rates are $0.000024 per vCPU-second and $0.000003 per GiB-second. A [4 vCPU, 8 GiB replica](https://learn.microsoft.com/en-us/azure/container-apps/containers#vcpu-and-memory-allocation-requirements) in a supported environment is $315.36 before grants. Memory and CPU sizes are paired. Activity, idle status and scale-to-zero change the [billed seconds](https://learn.microsoft.com/en-us/azure/container-apps/billing). |
| [Cloudflare Durable Objects on Workers Paid](https://developers.cloudflare.com/durable-objects/platform/pricing/)                                                                 | Duration depends on time eligible for billing at 128 MB per object. Eligible hibernating sockets avoid duration charges. An incoming WebSocket message counts as 1/20 of a request and outgoing WebSocket messages have no request charge. Averages from the container benchmark cannot predict hibernation.                                                                                                                                              |

For a concrete traffic example, repeat the five-second, 50,000-client workload with 200 of 2,000 rooms sending updates.
Each active room sends 50 cursor frames of 128 bytes and ten edit frames totaling 616 bytes in that sample. Each message
has 24 recipients. Edit sizes vary over the longer run. This works out to 6,735,360 outgoing payload bytes per second.
If sustained around the clock for 730 hours that is 17.70 decimal TB. One hour per day for 30 days gives 727 GB. The
calculation omits transport overhead, inbound traffic, snapshots, reconnects, heartbeats, compression and direct
peer-to-peer delivery.

At
[Azure's standard North American internet egress rates over Microsoft's premium network](https://azure.microsoft.com/en-us/pricing/details/bandwidth/),
the around-the-clock example alone would cost about $1,501 for outgoing data if the first 100 GB were available and the
next tiers cost $0.087 and $0.083 per GB. A CDN, alternate routing or included transfer changes this example. Measure
recipient bytes and skip redundant cursor positions before budgeting for a host. The [traffic experiments](bandwidth.md)
measure compact cursors, viewport subscriptions and document diffs separately.

For an illustrative Cloudflare deployment with one object per room, 50,000 initial connections, 2,400 incoming WebSocket
messages per second for the same 730 hours and no other requests, the request charge is $47.25. This assumes an unused
million-request allowance and rounds billable requests up to whole millions at $0.15 each. If all 200 sending objects
accrue duration continuously and all other rooms hibernate, the example adds $837.50 for duration. That uses 0.128 GB
per object, a 400,000 GB-second allowance and $12.50 for each started million billable GB-seconds. At 1% billable time
for those same 200 objects the duration component would be $12.50. Neither duty cycle was measured. Include the Workers
plan, storage operations, other traffic and actual observed billable time in a quote.

## Release decision

Use the portable Axum and Yrs service with Yjs clients for the first implementation. Keep the client protocol, access
tests and document fixtures portable. Any future runtime must pass the same receipt, live revocation, shutdown and
recovery tests. Measure on real routes with TLS and durable writes, slow receivers, multilingual documents, large pastes
and reconnect storms. Test full-day memory and egress before selecting a production buffer size or claiming capacity,
savings or sub-30 ms device latency. Treat bandwidth, CPU and memory as separate decisions.
