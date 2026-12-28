# What the features' events still need

Customers will build on the features' events, so each one has to be there, go to the right organization, and say what
happened. Every action, server call and timer of the features was followed in the source to see which event it sends.
What was wrong or missing is fixed, and this page has what's left to build and what stays as it is.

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
