# Flows an organization makes

An organization's admins can make flows of their own, for the kinds of records whose rules set `orgFlows`:

```ts
workflows({
  // ...
  subjects: {
    design: {
      flows: ["design-approval"],
      orgFlows: true,
      canStart: ({ actor, subjectId }) => designs.canEdit(actor, subjectId)
    }
  },
  canManage: ({ actor }) => actor.roles.includes("admin")
})
```

```ts
await app.api.workflows.createFlow(
  {
    key: "two-lawyers",
    subjectTypes: ["design"],
    definition: {
      name: "Two lawyers",
      steps: [{ key: "legal", requires: [{ group: "legal", count: 2 }] }]
    }
  },
  { request }
)
```

A `definition` is written as [a flow in code](flows.md) is, and follows the same rules. It holds no code: it names the
app's groups, conditions and checks. A limit, such as "over 25,000", is a condition that reads the organization's own
setting.

## Actions

Each is for the people `canManage` allows, for the organization they're acting in. Server code names the `orgId`, or
`null` for an app without organizations.

| Action                                                                   | Address                                  | Does                                                                         |
| ------------------------------------------------------------------------ | ---------------------------------------- | ---------------------------------------------------------------------------- |
| `createFlow({ key, subjectTypes, definition, enabled? })`                | `POST /api/apps/workflows/flows`         | Adds a flow. Returns `TAKEN` for a key the app or the organization uses      |
| `updateFlow({ flow, definition?, subjectTypes?, enabled?, ifVersion? })` | `PATCH /api/apps/workflows/flows/:flow`  | Changes what it's given. A `definition` replaces the whole one               |
| `removeFlow({ flow, ifVersion? })`                                       | `DELETE /api/apps/workflows/flows/:flow` | Removes a flow, and returns nothing                                          |
| `getFlow({ flow })`                                                      | `GET /api/apps/workflows/flows/:flow`    | Returns a flow with its `definition`                                         |
| `listFlows()`                                                            | `GET /api/apps/workflows/flows`          | Returns every flow without its `definition`, and any `problems` that stop it |

- **A flow that couldn't work is refused** with `INVALID_INPUT`. Each of the error's `issues` has a message and the
  `path` of its step, such as `["definition", "steps", 1]`.
- A flow is named by its `key`, which `createFlow` sets and the others take as `flow`. It never changes.
- **Pass the `version` you read as `ifVersion`**, so two people editing at once can't undo each other. It returns
  `CONFLICT` when someone else has changed the flow since.
- An update that leaves everything as it was isn't saved, so the `version` stays and no event is sent.
- `enabled: false` turns a flow off. Nothing starts with it, and what's running carries on.
- An organization can have up to 100 flows, each up to 64 KB.

## Runs

A run starts with one as it does with any flow, by its key:

```ts
await app.api.workflows.start({ ...design, flow: "two-lawyers", version: "rev_8" }, { request })
```

- **A run keeps the steps it started with**, whatever happens to the flow later.
- Its `data` is any JSON object up to 16 KB, so a condition has to allow for a missing fact.
- Its key can be any string in the app's types, and only for records whose rules set `orgFlows`. The flows in code are
  still checked as the app compiles.
- `useWorkflow({ ...record, flow })` shows one, since only the app's own flows have [a hook](../README.md#every-hook)
  named after them.

## When the app changes

A deploy can remove something a flow names, such as a condition, or add a flow in code with the same key. `listFlows`
then says why in the flow's `problems`, and `start` refuses it until an admin changes it. With the same key, the flow in
code is used. A run that has already started [waits for an admin](../README.md#when-something-goes-wrong) when it
reaches a name that's gone.
