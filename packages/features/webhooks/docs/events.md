# What the features' events still need

Customers will build on the features' events, so each one has to be there, go to the right organization, and say what
happened. Every action, server call and timer of the ten features was followed in the source to see which event it
sends. This page has what came out. All of it is part of the [build](spec.md#build-order). Nothing of it is built yet,
and this page goes away once it is.

Reactions, anchors, mentions and presence need nothing here. No feature declares an event that it never sends.

## Wrong today

| Feature              | What happens                                                                                                                                                | Instead                                                                                     |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Approvals            | A record moves to another organization while it's being approved. The new organization hears `run.cancelled`, and the old one, whose approval it was, never | `run.cancelled` and `step.ended` go to the old organization, and `run.moved` to the new one |
| Domains              | Globex proves that it owns a hostname Acme had. Acme's `domain.status.changed` names somebody at Globex as its `author`                                     | `author` is `null`                                                                          |
| Domains, Short links | A check that runs by itself, or a link that expires, names whoever added the domain or made the link as its `author`, months later                          | `author` is `null`, as core asks for deadlines, and as approvals does it                    |

## Missing

| Event                                                  | When                                                                                     | For                                                                                     |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `run.moved` `{ run, fromOrgId }`                       | An approval moved to another organization with its record                                | As above. `fromOrgId` stays inside the app, as in `thread.moved`                        |
| `run.unblocked` `{ run, step }`                        | An approval that nobody could answer goes on, such as after an admin asked somebody else | `run.blocked` warns somebody, and nothing says that it's solved                         |
| `step.overridden` `{ run, step, decision, to, note }`  | An admin decided a step in place of the people who were asked                            | Without it, that looks like a closed vote. An auditor wants to know it, and the reason  |
| `domain.certificate.renewalFailed` `{ domain, error }` | A domain that works couldn't get its next certificate. Once, until it could              | The domain still works for some weeks, so there's time to fix it before visitors notice |

## Says too little

| Event                                      | Gets                | Because                                                                                                           |
| ------------------------------------------ | ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `run.cancelled`                            | `note`              | The reason somebody gave is in the approval's history, and not in the event                                       |
| `run.approved`                             | `validUntil`        | An approval that ends after a year says so only when it's about to end                                            |
| Every event of domains                     | `error` in `domain` | `failed` can mean that 7 days ran out, that the provider refused, or that another organization has the domain now |
| `link.updated`                             | `changed`           | Turning a link off and changing where it goes look the same. When nothing changed, there's no event               |
| `link.granted`, for the app's own code     | `for` and `signIn`  | "Sam opened the proposal" needs who the link was made for, and whether they still have to sign in                 |
| `schedule.removed`, for the app's own code | `orgId`             | When it was a location's schedule, nothing says whose                                                             |

Each name and field is like one that's already there: `changed` as in scheduling, `note` as in `response.recorded`,
`validUntil` as in `run.extended`.

## An example of each

Every event that can leave gets one [example](spec.md#sending-a-test), next to where it's declared. That's about 70
short ones:

```ts
"comment.created": defineEvent<CommentEventData>({
  getOrgId: ({ orgId }) => orgId,
  isRestricted: ({ thread }) => thread.visibility !== "default",
  example: {
    subjectType: "task",
    subjectId: "task_example",
    orgId: "org_example",
    thread: exampleThread,
    comment: exampleComment
  }
})
```

- **The ones of a feature share their records**, such as one comment and one thread. So an event is one line, and a new
  field has to be added in one place.
- **They're made up in a way that shows**: ids that end in `_example`, and addresses at `example.com`.
- **A test in each feature** checks that every event with a `getOrgId` has one.

## Saved right after the change

Most events are saved in the same write as their change. These are saved right after it, once it's clear that something
changed. When a server stops between the two, the change is there and nobody hears of it:

- Domains: all but `domain.added`.
- Short links: `link.milestone`.
- Attachments: `file.uploaded`, and `file.deleted` for a draft.
- Comments: `thread.deleted`, when somebody deletes the last comment.

That's a few milliseconds, and none of these costs a customer money or a booking. So they stay as they are.

## Looked at, and left as it is

| What                                                                   | Why                                                                                                                    |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| A host asks to move a booking and says no to its time                  | One event, `booking.rescheduleRequested`, so nobody gets two emails about it. The [spec](spec.md#which-events) says so |
| An event for the end of a meeting                                      | `event.reminder` with a time after the event does it                                                                   |
| An event for each link that goes with a person or a record             | What goes with something bigger that's removed isn't sent for reactions and files either                               |
| `attachment.removed` for more than the first 100 records of one file   | `file.deleted` still says that the file is gone                                                                        |
| The words of a person who's removed from comments                      | The app removes people from every feature, so it [says it once](spec.md#removing-things), for all of them              |
| A person's bookings that move to another account of theirs             | Nothing changes for the organization                                                                                   |
| Which reminder a `step.overdue` is, and what changed in `flow.updated` | Nobody has needed it yet. Either is one more field when somebody does                                                  |
