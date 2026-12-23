# Flows

A flow has a `name`, its `steps` in order, any [`detours`](#detours), and [its options](#options). A run is at one step
at a time.

## Steps

| Field          | Holds                                                                                                                         |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `key`          | Lowercase words joined by hyphens, unique in the flow                                                                         |
| `name`         | What people see. The `key`, by default                                                                                        |
| `requires`     | Who has to approve, as one or more requirements. The step is approved when all of them are met                                |
| `on`           | Where each outcome leads, when it isn't [the usual place](#where-a-step-leads)                                                |
| `deadline`     | When it's overdue, as [Deadlines](#deadlines) describes                                                                       |
| `revises`      | `true` when the people here make the changes, so [a new version](../README.md#when-the-record-changes) doesn't interrupt them |
| `selfApproval` | `true` lets the person who started the run approve here. Otherwise, only `starter: true` asks them                            |

Work that happens side by side is several requirements in one step.

## Requirements

Each requirement names one of these:

| Requirement        | Who it asks                                                    |
| ------------------ | -------------------------------------------------------------- |
| `chosen: "client"` | The people named under that word when the run starts           |
| `group: "legal"`   | The people the app's function returns when the step opens      |
| `role: "board"`    | Anyone who has that role in the organization when they respond |
| `people: [...]`    | The same people every time                                     |
| `starter: true`    | The person who started the run                                 |
| `check: "brand"`   | A program                                                      |

A person is `{ userId }`, `{ name, email }` or `{ name, id }`.

And says how they're counted:

- **`count`** is how many must approve: a number, `"all"`, `"majority"`, which is more than half, or a share such as
  `{ share: 2 / 3 }`. It's 1 by default. A check has none.
- **`vote`** makes a rejection a vote against, as [Votes](#votes) describes. Without it, one rejection ends the step.
- **`when`** names a condition. The requirement is left out when it returns `false`. A step with no requirements left is
  passed over, and the run goes where the step's approval would lead.
- **`key`** names it. It's the word the requirement already has, such as `legal`, so only two with the same word need
  one.

**It counts the people it asks who have responded or still can.** So `"all"`, `"majority"`, a share and a quorum are all
out of the same people, which leaves out:

- the person who started the run, unless it asks for them or its step sets `selfApproval`
- anyone [`separate`](#options) turns away
- anyone who has abstained or no longer has the role

A role's people are read when its step opens, whenever someone responds, and at the deadline. Nothing tells workflows
when a provider's roles change, so give a step that asks a role a deadline. Counting everyone with a role needs an
identity adapter with `listMembers`. Without it, a role can only be asked for a number of approvals, and `start` refuses
anything else. A requirement can ask up to 100 people.

One person in two requirements counts toward both. A step that needs two from payroll and one from HR counts someone in
both teams as one of each, and still waits for a second person from payroll.

**With `chosen`, whoever starts the run picks who approves it**, and being picked lets someone see the record. When
that's too much trust, use a group. A client's contacts can be one:
`client: ({ run }) => crm.contactsOf(run.subjectId)`.

## Where a step leads

| Outcome   | When                                     | Usual place                                             |
| --------- | ---------------------------------------- | ------------------------------------------------------- |
| `approve` | Every requirement is met                 | The next step in the list, or `approved` after the last |
| `reject`  | Someone rejects, or a vote is lost       | `rejected`                                              |
| `changes` | Someone asks for changes                 | `starter`                                               |
| `overdue` | Its deadline passes with nothing decided | Nowhere: it stays open                                  |

`on` sends an outcome somewhere else: to another step's `key`, or to `approved` or `rejected`, which end the run. An
outcome can have several routes. They're tried in order, and the usual place comes last:

```ts
steps: [
  { key: "designer", requires: [{ starter: true }], revises: true },
  {
    key: "brand",
    requires: [{ check: "brand" }],
    on: { reject: [{ to: "senior", when: "manyIssues" }, { to: "designer", max: 3 }] }
  },
  { key: "reviews", requires: [{ group: "legal" }, { chosen: "client", count: "all" }] }
],
detours: [{ key: "senior", requires: [{ group: "senior-designers" }], on: { approve: "reviews" } }]
```

- **`when`** names a condition, which can also read the `response` that ended the step. So a route can depend on what a
  check found.
- **`max`** is how many times the route can be taken, up to 20. The count starts again once its step leads somewhere by
  a route without a `max`, such as when the brand check approves. Nothing else resets it.

## Detours

A detour is a step outside the list, such as an appeal or a declined card. The run only goes there when a route says so,
and each says where its approval leads. So the list alone is what happens when everyone approves.

**`starter` is a detour every flow has**, for sending work back to the person who started it:

```ts
{ key: "starter", name: "Changes requested", requires: [{ starter: true }], revises: true, on: { approve: firstStep } }
```

A flow can write its own step called `starter` in its place, such as to give it a deadline.

## Votes

With `vote`, `reject` is a vote against, and `count` is `"majority"` unless the flow says otherwise. The requirement is
met once enough have voted for, and lost once that can't happen any more, without waiting for everyone. A tie loses,
since half isn't a majority. Someone who's only there to vote can't ask for changes.

**`vote: { quorum: "majority" }` sets the fewest who must vote**: a number, `"majority"` or a share. With one:

- **Nothing is won or lost until the quorum has voted.**
- **At the step's deadline, whoever hasn't voted is left out**, and the same `count` applies to the rest. So silent
  members can't hold a vote up, and a majority is then more than half of the votes.
- **A vote without its quorum decides nothing.** The step is `overdue`, and the flow says what that means: vote again,
  reject, or ask someone else.
- **When nobody votes for or against, the vote is lost**, unless it's `{ count: "all", vote: { quorum: 0 } }`. That lets
  silence pass: a committee has seven days to object, and otherwise it's approved.
- `quorumCountsAbstentions: true` counts whoever abstains toward the quorum. They still aren't counted for or against.

**`vote: { closed: true }` keeps who voted which way private.** People see the totals once the vote ends, and before
that only that it's open. Voters see their own vote, and the app's `canSeeVotes` says who sees everyone's. History and
events follow the same rule, including when someone takes a vote back. It covers only votes. When the same step also
asks someone for a review, their answer and any changes they ask for show as usual, unless that answer is a vote too.

## Deadlines

```ts
deadline: { dueAfter: 5 * 24 * 60 * 60, remindBefore: 24 * 60 * 60, remindEvery: 24 * 60 * 60 }
```

- `dueAfter` is in seconds from when the step opens. The app's `dueAt({ run, step, openedAt, dueAfter })` can change it,
  such as to skip weekends or to end when a booking starts.
- `remindBefore` emits `step.dueSoon` that long before, with who's still waiting.
- When it passes, a vote with a quorum is counted. If that doesn't settle the step, the `overdue` route is taken.
  Without one, the step stays open and `step.overdue` is emitted, again every `remindEvery` seconds, up to 10 times in
  all.
- **When a deadline ends a step, it ends at that moment.** Later responses are refused, even before the event that moves
  the run is delivered. At a step that stays open, they still count.
- While a step has nobody to ask, its deadline does nothing. It starts again once there's someone.

So a booking that's accepted when its host doesn't answer has `on: { overdue: "approved" }`, and one that brings in
someone else has `on: { overdue: "senior" }`.

## Options

| Option      | Says                                                                                                                                                                                                      |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data`      | A schema for the facts a run carries, such as `{ amount: 30000 }`, which conditions and groups can read                                                                                                   |
| `separate`  | `true` keeps someone who responded at one step of a run from responding at a different one. The same step opening again is fine. It never turns away the starter where a requirement says `starter: true` |
| `keepPlace` | `true` keeps a run at its step when [the record changes](../README.md#when-the-record-changes), with the approvals from the steps before it                                                               |
| `valid`     | How long an approval lasts, as `{ for, remindBefore }` in seconds. For ever, by default. `remindBefore` emits `run.lapsing` that long before the end                                                      |

## Checking a flow

A flow is checked when the app starts, with every problem listed. A run is approved when an approval reaches the end of
the list, or when a route says `approved`. So a flow that breaks one of these two rules is refused:

1. **A refusal needs someone to overturn it.** After a rejection, a request for changes or a missed deadline, a run is
   only approved once it goes back to the step that refused, or is approved by another step that always asks someone
   besides the person who started the run. Otherwise, filing an appeal could approve an application by itself. A check
   doesn't count, since it may only say that the appeal was filed. The step that refused can still lead straight to
   `approved`, such as for a booking accepted by silence.
2. **A loop can't run by itself.** Each one has a route with a `max`, or one that only a person can take: the approval
   of a step that always asks a person, or a rejection or request for changes at a step with no checks.

A vote with `quorum: 0` doesn't count as asking a person in either rule, since silence can decide it. As well as those:

- Every name must exist, every step and `approved` must be reachable, and no step can be called `approved` or
  `rejected`.
- Two steps can't share a `key`, and nor can two requirements in one step.
- An `overdue` route needs a deadline, and the last one is always taken, so a deadline either ends a step or doesn't.
- A quorum needs a deadline too, and an `overdue` route unless it's 0 and the step's only requirement.
- No route can follow one that's always taken.

A run whose every step is passed over is approved, such as an invoice under every limit. A flow that should always ask
someone has a step without a `when`.

Limits: 50 steps a flow, 10 requirements a step, 100 people a requirement, and 500 steps opened in a run.
