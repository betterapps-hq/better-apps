# Scaling Collaboration

The [Collaboration proposal](spec.md#scalability-requirements) requires horizontal scaling across rooms and efficient
delivery within a room. Use the same room semantics on a single host and across a fleet. Keep placement and storage
decisions behind the server boundary. See [replica operations and measurements](replicas.md) for the implemented scope.
The million-room case remains unverified.

## What grows independently

| Demand                                      | What to measure                                                | How to respond                                                                                 |
| ------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| More saved records                          | Index size, storage, backup time, cold reads                   | Keep closed records out of memory. Load by key.                                                |
| More open rooms                             | Resident room state, document bytes, active tasks, CPU         | Distribute groups of rooms across owners. Release unused state.                                |
| More readers in a room                      | Sockets, join bytes, recipient deliveries, outbound bandwidth  | Share encoded data across authorized recipients and distribute delivery across gateways.       |
| More simultaneous writers                   | Pending bytes, time to commit, storage operations, update size | Isolate busy rooms, bound queues and spread independent documents across storage partitions.   |
| Bigger documents or longer histories        | Decode memory, time to replay, snapshot size                   | Load lazily, checkpoint by replay cost and transfer missing changes.                           |
| Frequent joins, reconnects or uneven demand | Opens per second, rejected work, skew and recovery latency     | Share concurrent loads, reserve capacity for recovery and schedule work fairly across tenants. |

Use **50,000 concurrent participants in one room** as the upper target for design and load testing. Attendance policy
belongs to the app. Larger rooms receive best-effort service. The threshold triggers no admission check, deployment
restriction or special routing. Do not plan extra infrastructure or performance work for larger individual rooms. Size
the whole deployment separately from this target.

### Example with many documents

One example has one to ten participants per open document. A platform can have ten million stored documents and only ten
thousand open at a given moment. A million simultaneously open documents is a different workload. The following examples
assume one tab per person, three people per open room and edits in 10% of open rooms during the measurement interval.

| Stored documents | Open rooms | Connections | Rooms receiving edits | Updates/s at two edits per writing room |
| ---------------: | ---------: | ----------: | --------------------: | --------------------------------------: |
|       10,000,000 |     10,000 |      30,000 |                 1,000 |                                   2,000 |
|       10,000,000 |    100,000 |     300,000 |                10,000 |                                  20,000 |
|       10,000,000 |  1,000,000 |   3,000,000 |               100,000 |                                 200,000 |

Size persistent storage, indexes and backups from saved documents, data size and retention. Size the runtime from actual
connections, room count, decoded documents, joins per second and queues. Size the commit path from accepted edits,
receipts, checkpoint work and their bytes. A solo author generates saves but no remote deliveries. For an update sent to
all other participants, count one delivery per eligible peer. A room of ten has nine other people per sender. Extra tabs
can increase socket count without adding people. Report both counts.

The [small-room measurements](self-hosting.md#many-small-rooms) hold the sockets constant and vary the number of open
documents. They establish why a sockets-only limit is misleading. They do not size a production replica.

### Example with a busy room

A single presenter sending ten updates per second to 49,999 viewers creates 499,990 recipient deliveries per second. At
100 bytes each, that is about 50 MB/s before headers, snapshots, acknowledgments or retries. Ten such senders multiply
the traffic by ten at the same audience size. Measure delivery rate and bytes alongside participant count. Increasing
writer count also increases work at the document owner.

- Send each change once per interested gateway and authorized audience. Let the gateway write to its local sessions.
  Share immutable bytes when the payload and disclosure policy match. Keep per-session queues bounded.
- Avoid preallocating state for every sender and recipient pair. Page the permitted roster at a consistent revision and
  send membership changes after that revision. Bound each connection's recently used cursor targets. A cache miss sends
  the full current position. Coalesce replaceable updates before encoding.
- Move a busy partition to a host with spare capacity or move other partitions off its host. Delivery can use multiple
  gateways. One owner still serializes commits for each document. More gateways cannot fix an overloaded commit path.
  Report the sustainable write rate and apply backpressure at the measured bottleneck.

## One server and the room lifecycle

The first release runs one Axum process. It owns all rooms in its deployment. The
[room registry](implementation.md#room-implementation) is an in-memory map of open and briefly retained rooms, keyed by
deployment, organization, subject type and record ID. Check the current document generation on admission and every
write. A generation changes on deletion and recreation or a restore. An instance restart leaves the generation intact.

| State    | What stays allocated                                           | What happens next                                                                                                         |
| -------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Closed   | Durable data only, if the document has been initialized        | The first authorized join or server operation opens the room.                                                             |
| Opening  | One registry entry and a bounded set of waiters                | Concurrent arrivals share initialization. Check each caller's rights separately. Propagate failure and release the entry. |
| Open     | One task, bounded queues, live sessions and latest presence    | Load the document only when an authorized operation needs it. A presence-only subscriber never triggers a document read.  |
| Draining | Only pending work and a bounded grace period for quick returns | Resolve outstanding commits. Reuse the same owner on a valid rejoin or evict it and remove the registry entry.            |

- Check permission before spending a document load. On first content access, read one checkpoint and the ordered updates
  after it by indexed key. Deduplicate simultaneous loads. Do not hold a registry lock during I/O or decoding. Never
  treat a failed read as a blank document. Cap concurrent loads and the bytes being decoded per tenant and host.
- A user who opens a folder or runs a search reads app projections. That request never opens a socket or constructs a
  Yrs document per result. Background edits enter the same owner and commit path, with a short-lived reference.
- Release a loaded document once no document consumer or pending write needs it, even if presence is still open. On last
  disconnect clear transient data. Cancel eviction on rejoin and guard delayed cleanup by unique task identity. A
  bounded, byte-limited idle cache can shorten reopen time. Under pressure evict safe idle entries first. Do not require
  a fresh full snapshot on every close. The committed log already provides recovery.
- Closed records have no resident actor, task, timer, socket, subscription, lease renewal or periodic scan. Schedule
  expiry through a shared deadline queue. Enqueue compaction when an update exceeds a byte or replay budget. Bound that
  work, verify checkpoints before trimming the log and retain receipts across the retry window.
- Enforce process exclusivity on a single persistent volume. Stop admission, drain and release it before replacement.
  Reopen on demand after restart. Single-host installations accept an outage during replacement.

## Distributing open rooms

Scale out when the tested per-instance budgets or the required availability exceed a single host. Keep one authoritative
room owner at a time. Many people may edit the document. Only the owner orders accepted commits. The same binary can
accept sockets and own rooms. Separate gateway and owner fleets only if their load diverges.

```text
Client A ── gateway 1 ──┐
                       ├── partition 7 on server B ── page 42 task ── store
Client B ── gateway 2 ──┘                          └── page 81 task ── store
Client C ── gateway 1 ──── partition 9 on server A ── page 65 task ── store
```

### Routing

1. Resolve the authorized room key and its home region. Use a documented, stable hash of the full, unambiguous key into
   a fixed set of logical partitions. Include the document ID so a busy tenant can span many servers. Retain the full
   key for lookup and isolation. A hash collision never merges rooms.
2. Assign partitions to healthy instances by measured load. Use more partitions than instances to allow small moves.
   Store a routing entry per partition with owner, monotonically increasing term and expiry. Gateways cache this bounded
   table. Adding capacity changes selected assignments without rehashing every document or enumerating dormant rooms.
   Partition count is a deployment decision. Changing it requires an explicit repartitioning plan.
3. Accept the WebSocket on any healthy gateway. Dispatch locally when it owns the partition. Otherwise forward over a
   shared authenticated private connection to its owner, or an owner-addressed provider bus. Multiplex rooms. Keep no
   permanent per-document broker channels. Include room, generation, term and authorized audience in each envelope.
   Discard stale terms and refresh stale routes. Never route by a browser-supplied tenant or a sticky cookie.
4. The owner runs independent tasks for rooms within its partitions. Avoid a single command queue per partition.
   Distribute each accepted change once per interested gateway and disclosure scope. Apply final session checks before
   delivery. Scope a presence update to eligible peers of that room. Do not broadcast it to every replica.

### Ownership and failure

Use one renewable ownership lease per assigned partition. Per-document leases would make coordination traffic
proportional to open rooms. For example, a five-second renewal interval with one million live room leases would require
200,000 renewals per second. With 4,096 partitions it requires about 819 per second before batching. Both numbers are
illustrations. Test renewal overhead, movement size, failover time and contention before sizing the partition table.
These leases are independent of optional document editing locks.

- Claim an expired or released assignment atomically with a higher term using store time. Keep the term across restarts.
  Stop accepting writes when renewal fails. Check the current owner, term, expiry, document generation, access fence and
  expected revision at the durable write. Commit the update, receipt and head together. A cache lock or a successful
  route lookup cannot authorize a write.
- Co-locate the partition fence with its documents in the transactional store. For PostgreSQL, a short
  [shared row lock](https://www.postgresql.org/docs/current/explicit-locking.html#LOCKING-ROWS) on the ownership row can
  exclude a handoff during a commit while independent documents advance their own heads. Validate the lease under that
  lock and serialize conflicting writes at the document row. Keep decoding and network I/O outside the transaction. Test
  renewal starvation and lock waits. Ensure the successor cannot publish a new term until prior transactions finish. An
  isolated or expired owner rejects new work.
- For a planned move, stop new work in the partition, finish or reject outstanding batches, release the lease
  conditionally and advance the term. Rebind gateways and replay only rooms with live demand. A change of compute owner
  moves no stored bytes between databases. A crash follows the expiry path. A gateway failure requires new sockets with
  jittered reconnects and fresh tickets.
- Reauthorize every session before resuming. Reconstruct presence from live clients. Retry unconfirmed edits by their
  original batch IDs. Compare generation and confirmed revision on heartbeat and repair missing notifications from the
  document log. A quiet client can otherwise miss the final update. Pause writes when authority is uncertain.
- Give each room one home region. Regional failover, cross-region data residency and simultaneous writes in multiple
  regions require separate decisions.

## Keeping storage and traffic bounded

Use shared tables keyed by the full scoped identity and generation, with ordered revision lookups and a unique receipt
key. Pool connections per process. Put a ceiling on the sum of pools across replicas. Partition storage only when
measured read, commit or maintenance load requires it. Keep each partition's documents, receipts, updates and ownership
fence together. Moving a storage partition needs its own verified handoff. Never split an application's document or
change its undo and permission semantics automatically.

Set per-tenant and fleet budgets for sockets, open rooms, decoded bytes, concurrent loads, queued bytes and write rate.
Schedule fairly across tenants. When overloaded, suppress redundant presence, shorten idle retention, then limit new
opens and return explicit retry guidance. Preserve capacity for acknowledgments, revocation and draining. Check actual
resource use before throttling. Apps can impose separate attendance policies.

## Cloud deployments

The initial deployment uses one portable server. The scaling mechanisms below apply only when distributed ownership and
recovery pass the release checks. No provider creates a cloud resource per stored document.

| Environment    | Initial route                                              | When scaling out                                                                                                                                                                       |
| -------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Self-hosted    | One process and persistent SQLite or PostgreSQL            | Use a shared store with transactional fencing and route whole partitions to replicas.                                                                                                  |
| AWS            | Same server image behind the load balancer with PostgreSQL | [ECS Service Auto Scaling](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/service-auto-scaling.html) adds Fargate tasks. Rebalance partitions after readiness.            |
| Azure          | Same image on Container Apps with PostgreSQL               | [Container Apps scaling rules](https://learn.microsoft.com/en-us/azure/container-apps/scale-app) add replicas. Give each live revision a unique instance ID and drain before scale-in. |
| Cloudflare app | Browser connects to the external room endpoint             | Scale the endpoint as above. A native Durable Objects implementation is deferred.                                                                                                      |

For AWS verify WebSocket upgrades, uncached routing and drain through CloudFront and the ALB. For Azure verify ingress
idle handling and revision overlap. AppSync Events and Web PubSub are unnecessary for this WebSocket path. Valkey or
Redis can relay transient notifications in a distributed installation. They are optional and never hold the only copy of
an acknowledged edit. The [provider templates](../../packages/adapters/provider-aws/src/release.ts) and
[Azure release definition](../../packages/adapters/provider-azure/infra/release.bicep) describe the deployed apps.
Collaboration autoscaling needs separate testing.

## Capacity and release checks

Use separate gauges for open rooms, sockets, resident document bytes, queue age and current loads. Track rates for
opens, checkpoint reads, commits, recipient bytes, retries and reconnects. Measure p50, p95 and p99 for cold open, warm
join, remote delivery, durable acknowledgment and recovery. Compare per-instance peaks with fleet averages. Keep raw
tenant IDs, room IDs and document content out of metric labels. An HTTP request counter misses existing sockets.

For each measured resource divide peak demand by the sustainable per-replica budget at the target latency and round up.
Take the largest result. Include spare capacity for losing a host or zone, then verify storage, connection pool and
network limits independently. More replicas can overload a shared database. Scale out before saturation and scale in
only after a longer quiet interval and a successful handoff. Make capacity limits and cost visible in the plan.

| Test                                                                   | Evidence required                                                                                                                                                                        |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Seed a million closed records, then ten million with the same open set | No catalog scan at boot, no per-closed-room runtime allocations or recurring work. Measure index growth, cold load latency and memory.                                                   |
| Hold socket count fixed at occupancies 1, 2, 5 and 10                  | Report room and document memory separately from socket memory, including large and fragmented documents. Zero solo cursor traffic. Check receipts even without peers.                    |
| Grow one room in stages up to 50,000 participants                      | Vary readers and writers independently. Test joins, roster recovery, delivery across gateways and slow consumers. Publish the sustained mix that meets the latency and recovery targets. |
| Increase document size and history at constant membership              | Measure resident bytes, snapshot time, replay, checkpoint cost and latency for concurrent updates.                                                                                       |
| Mix busy and quiet rooms during a join surge                           | Report tail latency and service for unaffected rooms and tenants. Check per-tenant fairness and recovery after the burst.                                                                |
| Hold room count fixed and vary the writing fraction                    | Measure database saturation, queue growth and recipient bytes. Include idle readers, many tabs and one demanding tenant.                                                                 |
| Open and close distinct documents repeatedly                           | Simultaneous first opens share one load. Memory returns to a bounded level after eviction. A stale cleanup never removes a replacement.                                                  |
| Move from one to two to four replicas                                  | Run fixed total demand and then fixed per-replica demand. Measure skew, partition moves, availability and cost. Verify existing rooms stay isolated during rebalancing.                  |
| Crash an owner mid-commit and during a move                            | Block stale owners. Lose no acknowledged edits. Retry without duplicate effects. Recover missed notifications and enforce a concurrent revocation.                                       |
| Target a million simultaneous rooms                                    | Use multiple load generators and a distributed store sized from measured demand. Verify sustained operation, restart storms and failure headroom before advertising capacity.            |

The [local tests with 50,000 connections](self-hosting.md#many-small-rooms) spread them across multiple rooms. The
[single-room relay trials](benchmark.md) used up to 100 participants. Neither proves that one room can support 50,000
participants. Do not extrapolate a capacity claim from either experiment.

Test the real TLS and storage path on each provider. Measure input to paint on two physical devices for the 30 ms goal.
The loopback trials establish neither device latency nor production fleet capacity.
