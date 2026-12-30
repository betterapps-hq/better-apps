# Approval components

Part of the [components spec](spec.md). **This is a design. Nothing of it is built.** [How they're built](building.md)
has what they share. They come from `@better-apps/approval-workflows/components`. With
[the app's type](building.md#types), a flow's name is checked as the app compiles.

## One approval

| Component          | Shows                                                                                      | Hook                                 |
| ------------------ | ------------------------------------------------------------------------------------------ | ------------------------------------ |
| `ApprovalCard`     | Where it stands, whose turn it is, and what the viewer can do. It's made of the ones below | `useWorkflow`                        |
| `ApprovalButtons`  | Approve, reject, ask for changes, abstain                                                  | `useWorkflow`                        |
| `ApprovalSteps`    | Each step: who was asked, who answered, votes and deadlines                                | The run's `steps`                    |
| `ApprovalTimeline` | Everything that happened, the latest first                                                 | `useRunHistory`                      |
| `ApprovalBadge`    | "Approved", "Waiting on Kim", in a table or a header                                       | `useRunStatus`, `useRunStatuses`     |
| `StartApproval`    | Picks the people, and shows the steps before anyone is asked                               | `useFlowPreview`, `start`            |
| `ApproverPicker`   | Finds people, or takes a name and an address                                               | [`searchPeople`](building.md#people) |
| `VersionNotice`    | "This changed after Kim approved it", with "Ask again"                                     | `useRunStatus` with a `version`      |
| `ApprovalPins`     | An approval for each spot, such as the frames of a design                                  | `useRuns`, `useAnchorPosition`       |

```tsx
<ApprovalCard record={{ subjectType: "design", subjectId }} flow="design-approval" />
```

### What the card says

| Run                                     | It says                                    | The viewer can                                  |
| --------------------------------------- | ------------------------------------------ | ----------------------------------------------- |
| None yet                                | What approval is for                       | Ask for it, with `canStart`                     |
| `running`, and it's their turn          | "Your approval is needed", and by when     | Answer                                          |
| `running`, and it isn't                 | "Waiting on Kim and 2 others", and by when | Take back their own answer. Cancel, as an admin |
| `running`, back with whoever started it | "Kim asked for changes", with the note     | Say it's done                                   |
| `running`, and `blocked`                | "This needs an admin", and for admins why  | Put it right, as an admin                       |
| `approved`                              | Who approved it, when, and until when      | Ask again                                       |
| `rejected`                              | Who rejected it, with the note             | Ask again, with `canStart`                      |
| `cancelled`                             | That it was cancelled                      | Ask again, with `canStart`                      |
| `lapsed`                                | When it ran out                            | Renew it                                        |

### The buttons

- **Approving is one press.** Asking for changes and rejecting open a field for why, since whoever gets it has to know.
  `requireNote={false}` makes it optional.
- **Only answers that count are there.** Someone who's only asked to vote can't ask for changes. That needs
  [the hook to say so](spec.md#what-features-need-first).
- An answer can have files, with [attachments' add-on](collaboration.md#files) for `workflows.run`.
- When the step ended meanwhile, the answer is refused, and the card says what happened instead of an error.

### Steps and the timeline

- `ApprovalSteps` has each time a step was reached, so one that came back twice is there twice. Before it starts,
  `useFlowPreview` has every step. Once it runs, the steps still ahead need
  [a change in approvals](spec.md#what-features-need-first).
- **A closed vote only says that it's open.** When it ends it shows the totals, and never who voted which way, unless
  the app lets the viewer see that.
- `ApprovalTimeline` has a sentence for each kind of history entry. **One it doesn't know is shown by its `type`**,
  since approvals may add more.

## In a thread

**A comment thread can be approved**, such as "Go ahead with option B". The approval is about the thread, so whoever can
see the thread can see it.

```tsx
approvalsAddOn({ records: ["comments.thread"], flow: "sign-off" })
```

- **It sits under the thread's comments**, as a smaller card: "Waiting on Kim", then "Kim approved this".
- In the header it's a badge, so it can be seen on a thread that's folded up.
- "Ask for approval" is in the thread's menu, not a big button on every thread. People who are in the thread are offered
  first.
- **What someone writes with their answer is part of the approval**, and isn't posted as a comment as well.
- Resolving a thread and approving it are two things. An app that wants one to follow the other does so when it hears
  `run.approved`.
- The app allows it with `comments.thread` in approvals' `subjects`.

It also goes the other way. `commentsAddOn({ records: ["workflows.run"] })` gives any approval a thread, to talk about
it before answering.

## What's waiting

| Component       | Shows                                                                                          | Hook                    |
| --------------- | ---------------------------------------------------------------------------------------------- | ----------------------- |
| `ApprovalInbox` | Everything that waits on the viewer, the soonest deadline first, with several approved at once | `useWorkflowInbox`      |
| `ApprovalCount` | How many, for a menu                                                                           | `useWorkflowInboxCount` |

- **Each item says what it's about** with the run's `title`, and `renderRecord` adds more, such as a picture of the
  design.
- Up to 50 are approved together. **The ones that didn't work stay selected, each with its reason.**
- Rejecting is always one at a time.

## Without an account

**`GuestApproval` is a page for someone who opened a link**, such as a client. It has the record, which the app draws,
and the buttons under it. It says who they're answering as, and asks nobody to sign up.

It works through a [short link](../../packages/features/short-links/README.md#links-for-a-person-who-doesnt-sign-in)
made for that person, once the app allows it with `canApproveWhenShared`. Someone who only typed a name can't approve
anything.

## For admins

| Component         | Does                                                             | Hook                     |
| ----------------- | ---------------------------------------------------------------- | ------------------------ |
| `ApprovalsTable`  | An organization's runs, by flow and by what's stuck              | `useManagedRuns`         |
| `ManageApproval`  | Asks someone else, decides for them, reminds, extends or cancels | `useManagedRuns`         |
| `ApprovalHistory` | Everything between two dates, and a file of it to download       | `useOrganizationHistory` |

- **Deciding for someone else asks for a reason**, and says that the history will show it.
- "Remind" says when it was last done, since it works once an hour.
- The file is CSV, made in the browser from what the viewer may see.

## Flows

**An organization can make its own flows without code.** From `@better-apps/approval-workflows/components/flow-builder`.

| Component     | Does                                                                     | Hook                   |
| ------------- | ------------------------------------------------------------------------ | ---------------------- |
| `FlowBuilder` | The whole editor: a list of steps, the step that's open, and the diagram | `useOrganizationFlows` |
| `FlowList`    | An organization's flows, on or off, with what's wrong with any           | `useOrganizationFlows` |
| `StepEditor`  | One step: who, how many, votes, a deadline, and where each answer leads  | None                   |
| `FlowDiagram` | The steps and the lines between them                                     | None                   |

```tsx
<FlowBuilder
  subjectTypes={["design"]}
  groups={[{ key: "legal", name: "Legal" }]}
  conditions={[{ key: "over-limit", name: "Costs more than the limit" }]}
/>
```

- **It starts from a sentence, not from an empty canvas**: "Anyone in Legal approves", "Two managers, one after the
  other", or "A client, then us".
- **Steps are a list**, which can be put in order with a keyboard. The diagram follows and isn't what's edited, so a
  screen reader misses nothing.
- **Each step reads as a sentence:** "2 people from Legal, within 3 days".
- The app says which groups, roles, conditions and checks can be used, with names people know. Approvals has their keys
  only.
- **"Try it" shows who would be asked for one real record**, before anything is saved. That needs
  [work in approvals](spec.md#what-features-need-first): it only previews a flow that's saved and turned on.
- **What's wrong is said at the step it's about**, from the `path` of each issue.
- When someone else saved it meanwhile, the builder says so and shows both, instead of losing one.
- Turning a flow off says that what's running carries on.
