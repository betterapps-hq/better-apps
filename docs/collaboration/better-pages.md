# Better Pages deployment measurements

On January 1, 2027, two clients on the same computer joined the same page through each public HTTPS origin. CloudFront
routed AWS to Ohio. Azure Container Apps ran in West US. Cloudflare used a Worker and a SQLite Durable Object. The two
container deployments ran one room server each with PostgreSQL. See the
[local replica experiment](replicas.md#better-pages-release-check) for separate load tests.

## Message delivery

Each run sent 80 cursor positions and 40 alternating inserts and deletions through the Collaboration client. The sender
waited for the other client to observe each change. Edit time ends when the other client receives the revision and its
text matches. Saved time ends at the writer's receipt. A fresh reader checked the inserted text and another checked the
restored text and final revision. All three passed.

| Deployment    | Cursor median (ms) | Cursor p95 (ms) | Edit median (ms) | Edit p95 (ms) | Saved median (ms) | Saved p95 (ms) |
| ------------- | -----------------: | --------------: | ---------------: | ------------: | ----------------: | -------------: |
| AWS Ohio      |              68.65 |           76.19 |            68.58 |         76.63 |             67.52 |          74.54 |
| Azure West US |              35.74 |           45.09 |            40.40 |         55.56 |             39.12 |          47.15 |
| Cloudflare    |              46.43 |           61.86 |            70.95 |         79.95 |             76.74 |          86.37 |

These figures include the network path and exclude painting and pointer interpolation. No deployment met a 30 ms cursor
target from this location. Recheck from the regions your users work in before choosing a host.

## Holding Backspace

Two Chromium sessions used different accounts, a 1,250 px viewport and a 390 px viewport. The writer inserted 45
temporary characters, then sent Backspace every 33 ms for about 1.5 seconds. The reader counted characters left at
release and timed the remaining delay until the original text was back. Both sessions verified remote keyboard
selections. The reader reloaded to check persistence.

| Deployment               | Characters left at release | Catch-up after release (ms) |
| ------------------------ | -------------------------: | --------------------------: |
| AWS before batching      |                         31 |                       2,198 |
| AWS with batching        |                          3 |                         100 |
| Azure with batching      |                          2 |                          77 |
| Cloudflare with batching |                          3 |                         106 |

These are individual runs. Only AWS has a paired comparison. Edits awaiting transmission from the bound Yjs document can
now share a batch. The batch in flight stays unchanged for retries. A shared caret follows the previous relative
position until its batch is confirmed.

## Continued typing

On Cloudflare, pressing "a" 45 times at 33 ms intervals initially produced 21 visible text changes and only two distinct
caret positions before release. Waiting for the entire queue to empty kept the caret still. Publishing the last position
for each acknowledged batch gave 20 visible text changes and 42 distinct caret positions in the repeat. The browser
sampled the moving caret every 12 ms, including interpolated positions.

The writer then held Backspace to erase the temporary insertion. The table measures time between releasing each key and
the reader showing the final text. Every reader reloaded and verified the original text.

| Deployment    | Distinct caret positions during insertion | Typing catch-up (ms) | Backspace catch-up (ms) |
| ------------- | ----------------------------------------: | -------------------: | ----------------------: |
| AWS Ohio      |                                        49 |                  114 |                      75 |
| Azure West US |                                        82 |                   24 |                      48 |
| Cloudflare    |                                        42 |                   83 |                      77 |

## Deploying with two open editors

### Standalone baseline

Two Chromium sessions stayed on the same page through each baseline container rollout. The writer inserted one temporary
character during the interruption. The clock starts when the writer's socket disconnects. Remote time ends when the
reader displays that character. Saved time ends when the writer sees the save confirmation.

| Deployment    | Trial | Remote (ms) | Saved (ms) |
| ------------- | ----: | ----------: | ---------: |
| AWS Ohio      |     1 |       8,028 |      8,067 |
| AWS Ohio      |     2 |      13,124 |     13,152 |
| Azure West US |     1 |       1,033 |      1,058 |
| Azure West US |     2 |       1,540 |      1,679 |

Both editors stayed mounted in all four trials and the restored text matched. The second trial also verified selection
sharing after reconnect, with keyboard focus set explicitly. Two Cloudflare sessions observed no socket close through
two Worker releases. There is no measured reconnect time for Cloudflare.

The single-owner container deployments must release the PostgreSQL lock before the new room server can answer. AWS
showed a reconnect warning. Both Azure trials finished within the two-second grace period. This differs from
[moving a room between running replicas](replicas.md#what-users-see-when-a-room-moves).

### Managed handoff

The [managed runtime](replicas.md#managed-releases) lets the two revisions overlap. The rollout tests used the same demo
page, separate accounts and Chromium windows 1,250 and 390 pixels wide. Each browser's gap starts on socket close and
ends when it receives the document on the replacement connection. Remote and saved times still start at the writer's
disconnect, including the delay of about 200 ms before typing. The test checked the writer's save status after the
reader saw the character, so the saved time is an upper bound. Disconnects need not be simultaneous.

| Deployment    | Trial | Writer gap (ms) | Reader gap (ms) | Remote (ms) | Saved (ms) |
| ------------- | ----: | --------------: | --------------: | ----------: | ---------: |
| AWS Ohio      |     1 |             932 |           1,349 |       1,052 |      1,076 |
| AWS Ohio      |     2 |           1,582 |             990 |       1,672 |      1,690 |
| AWS Ohio      |     3 |           2,105 |           2,097 |       2,205 |      2,222 |
| Azure West US |     1 |             987 |             850 |       1,074 |      1,118 |
| Azure West US |     2 |             992 |           1,007 |       1,065 |      1,082 |
| Azure West US |     3 |             801 |             960 |         962 |        980 |

Both editors stayed open and shared selections after reconnecting. The test removed the temporary character and checked
that both editors matched the original text. These timings cover a small number of releases and do not establish a
latency guarantee.

During AWS trial 1, the reader disconnected 1,499 ms before the writer. The elapsed time from the first disconnect to
the visible edit was 2,551 ms. Only AWS trial 3 triggered the two-second warning. Both browsers briefly showed
“Reconnecting…”. The first successful ticket response arrived 1,398 ms after the writer disconnected. The writer
received the document 707 ms later. The third trial on each cloud included an extra access check after room
registration.

### Rollout failures and recovery

The trials above measure successful handoffs. During setup, a Fargate task advertised a link-local interface and failed
the peer check. Rolling back that deployment took 13,974 ms from the writer's disconnect to the visible edit. The
intermediate release that corrected interface selection took 2,824 ms. The runtime excludes link-local addresses.

The first Azure template used an API version that rejected two scale settings. A subsequent release with the default
HTTP rule scaled to five replicas. Overlap with five replacements exhausted the demo database's available connections.
One browser lost its editor during scaling, a login returned HTTP 500, and the app briefly returned HTTP 404 during
recovery. The revised template uses a higher HTTP threshold when there is no custom rule. The demo also limits its
database pool and the room server releases idle connections sooner. An earlier successful Azure handoff took 1,103 ms
before these adjustments.

### Local regression tests

The client tests use the in-memory transport. They delay receipts, interrupt sockets and return temporary ticket errors.
The [placement tests](../../servers/collaboration/src/room/rollout.rs) exercise two waves of replacements, rollback,
ordinary scaling, and partition terms. These checks need no cloud credentials or deployments.

In a separate local PostgreSQL exercise, four servers hosted 40 documents with an editor and a reader in each. Two
replacements joined before each pair of departures. The driver stopped each departing process and expired its lease in
PostgreSQL to simulate graceful removal. Four servers owned partitions after each wave. All 256 partitions changed
owners exactly once, and all 2,040 edits reached their readers. The clients made 212 admissions including the
initial 80. A gateway change and an ownership change can require separate reconnects. This exercise tested correctness
at low load and did not measure crash recovery or maximum capacity.

## Cursor rendering

A synthetic 1,200 px/s trace sent points every 20 ms with a repeating delay of 0, 5, 2, 7, 1, 3, 0 and 6 ms. A stopped
frame means the pointer stayed in the same position while the source kept moving. At 60 Hz, stopped frames fell from 35
of 175 to zero. Average visual delay grew from 12.53 to 23.84 ms. At 120 Hz, stopped frames fell from 207 of 355 to
zero, with average delay rising from 12.78 to 23.85 ms. A new gesture, a change of target or reduced motion skips
interpolation.
