/** The words and code samples on each feature's page. The pictures live with the pages themselves. */
import type { FeatureSlug } from "./features.ts"

export interface SetUpStep {
  name: string
  detail: string
  file: string
  code: string
  /** The line that adds the feature, counted from 1. */
  highlight?: number
}

export interface FeatureContent {
  /** Line breaks apply on wide screens only. */
  title: string
  subtitle: string
  /** One line about what's included. */
  note: string
  handles: { title: string; points: { name: string; detail: string }[] }
  steps: SetUpStep[]
  /** Features it connects to, and what that gives you. */
  pairs: { feature: FeatureSlug; detail: string }[]
}

export const featureContent: Record<FeatureSlug, FeatureContent> = {
  comments: {
    title: "Put comments on anything",
    subtitle: "Threads, replies, pins and resolving on any record in your app. Clients can join in without an account.",
    note: "You get the data, rules and React hooks. The screens are yours.",
    handles: {
      title: "Everything behind the comment box",
      points: [
        {
          name: "Access on every read",
          detail: "Your own rule runs each time, so a thread disappears with the access to it."
        },
        {
          name: "People who change or leave",
          detail: "New names show up everywhere. Removed people become “Former user”."
        },
        { name: "Double sends", detail: "A retry never posts the same comment twice." },
        { name: "Pins after a redesign", detail: "A pin says when its spot has changed or gone." },
        { name: "Counts for whole lists", detail: "Open and total threads for 50 records, in one query." },
        { name: "Edits, deletes and moderation", detail: "Authors manage their own. Your moderators manage the rest." },
        { name: "Replies that feel instant", detail: "Comments show at once, and roll back if the server refuses." },
        { name: "Records that move", detail: "Threads follow a record to its new organization." }
      ]
    },
    steps: [
      {
        name: "Say who can comment",
        detail: "One line per kind of record. People who can see it can read it.",
        file: "app.ts",
        code: `comments({
  subjects: { invoice: { canComment: canEditInvoice } },
  anchors: [elementAnchor()]
})`,
        highlight: 2
      },
      {
        name: "Start a thread from your server",
        detail: "Or skip this and let people start their own.",
        file: "server.ts",
        code: `await app.api.comments.createThread({
  subjectType: "invoice",
  subjectId: "inv_42",
  comment: { text: "Is this total right?" }
}, { request })`
      },
      {
        name: "Show it your way",
        detail: "Hooks for lists, threads, replies and counts. The markup is yours.",
        file: "comments.tsx",
        code: `const { threads, viewer } = commentsRepository.views.useThreads(invoice)
const createThread = commentsRepository.useCreateThread()`
      }
    ],
    pairs: [
      { feature: "mentions", detail: "Tag someone in a reply and it lands in their inbox." },
      { feature: "anchors", detail: "Pin a thread to the line, picture or button it’s about." },
      { feature: "attachments", detail: "Drop a file into a comment, with the same access rules." }
    ]
  },
  mentions: {
    title: "Mentions find\nthe right person",
    subtitle: "Type @ and pick from people who can open the record. Everyone gets one inbox for all of it.",
    note: "You get the data and the rules. The screens are yours.",
    handles: {
      title: "Everything behind the @",
      points: [
        { name: "Access checked twice", detail: "Once when you pick a name, and again when the message is sent." },
        { name: "Edits that add or drop people", detail: "Take someone out of a comment and it leaves their inbox." },
        { name: "Lost access", detail: "A mention hides as soon as its reader can’t open the record." },
        { name: "Mentioning yourself", detail: "Skipped, so nobody pings their own inbox." },
        { name: "Events that arrive twice", detail: "The same mention is only ever listed once." },
        { name: "Records that move", detail: "Mentions follow a record to its new organization." },
        { name: "Short excerpts", detail: "Up to 280 characters, with names filled in." },
        { name: "Leavers", detail: "One call removes every mention a person made or received." }
      ]
    },
    steps: [
      {
        name: "Add it next to comments",
        detail: "Comments already knows how to report who was named.",
        file: "app.ts",
        code: `features: [
  comments(commentOptions),
  mentions({ sources: [commentMentions] })
]`,
        highlight: 3
      },
      {
        name: "Suggest people as they type",
        detail: "Results are already limited to people with access.",
        file: "composer.tsx",
        code: "const { suggestions, search } = commentsRepository.views.useSuggestMentions(invoice)"
      },
      {
        name: "Show the inbox",
        detail: "Newest first, twenty at a time.",
        file: "inbox.ts",
        code: "await app.api.mentions.listMentions({ limit: 20 }, { request })"
      }
    ],
    pairs: [
      { feature: "comments", detail: "Name someone in a thread and they’re part of it." },
      { feature: "webhooks", detail: "Send each mention on to email or team chat." },
      { feature: "collaboration", detail: "See who’s here before you tag them." }
    ]
  },
  reactions: {
    title: "Reactions say it in one tap",
    subtitle:
      "Let people agree, celebrate or say thanks on anything in your app. You pick the emoji and how many each person gets.",
    note: "You get the data, rules and React hooks. The screens are yours.",
    handles: {
      title: "Everything behind one tap",
      points: [
        { name: "Two tabs, one tap", detail: "The cap lives in the database, so quick double taps can’t pass it." },
        { name: "Swapping", detail: "With a limit of one, a new emoji replaces the old one." },
        { name: "Chips that stay put", detail: "Counts change, but the order doesn’t jump around." },
        { name: "Your own emoji", detail: "Each organization can have its own set, including ones you draw." },
        { name: "Spelling", detail: "The same heart from two phones counts as one reaction." },
        { name: "Whole lists at once", detail: "Reactions for 50 records in one call." },
        { name: "Moderation", detail: "Anyone can take back their own. Moderators can remove any." },
        { name: "Lost access", detail: "No access to the record means no reacting to it." }
      ]
    },
    steps: [
      {
        name: "Pick your emoji",
        detail: "Leave the list out to allow any of them.",
        file: "app.ts",
        code: `reactions({
  subjects: {
    announcement: {},
    [commentSubjectTypes.comment]: {
      emojis: ["👍", "❤️", "🎉", "👀"],
      maxPerUser: 1
    }
  }
})`,
        highlight: 1
      },
      {
        name: "Show the counts",
        detail: "One hook gives you counts and a toggle.",
        file: "reactions.tsx",
        code: "const { reactions, toggle } = reactionsRepository.views.useSubjectReactions(announcement)"
      },
      {
        name: "Show the names",
        detail: "Loads a page at a time.",
        file: "reactors.tsx",
        code: `const { users } = reactionsRepository.views.useReactors(announcement, "🎉")`
      }
    ],
    pairs: [
      { feature: "comments", detail: "Agree with a comment without adding another one." },
      { feature: "attachments", detail: "Vote on photos, right on the photo." },
      { feature: "webhooks", detail: "Post to team chat when something takes off." }
    ]
  },
  attachments: {
    title: "Attachments\nwithout the\nupload headaches",
    subtitle: "Uploads, previews, private downloads and cleanup, for files on any record in your app.",
    note: "You get the data, rules and React hooks. The screens are yours.",
    handles: {
      title: "Everything behind the paperclip",
      points: [
        { name: "Limits per record", detail: "PDFs on invoices, images on comments, up to 25 MB each." },
        { name: "Unfinished uploads", detail: "A closed tab leaves nothing behind for long." },
        { name: "Deleted records", detail: "Their files go too." },
        { name: "Order", detail: "People drag files around, and the order sticks." },
        { name: "Several at once", detail: "Each file has its own progress and its own cancel." },
        { name: "Comments and drafts", detail: "The same feature covers records, replies and unsaved forms." }
      ]
    },
    steps: [
      {
        name: "Say what goes where",
        detail: "Types, sizes and counts for each kind of record.",
        file: "app.ts",
        code: `attachments({
  storage: r2Storage({ bucket: env.FILES }),
  subjects: {
    invoice: { contentTypes: ["application/pdf"], maxFiles: 10 }
  }
})`,
        highlight: 1
      },
      {
        name: "Let people upload",
        detail: "Progress and cancel are included.",
        file: "upload.tsx",
        code: "const { upload, uploads, cancel } = useUpload(invoice)"
      },
      {
        name: "List what’s there",
        detail: "With previews and download addresses.",
        file: "files.tsx",
        code: "const { files, detach, reorder } = attachmentsRepository.views.useAttachments(invoice)"
      }
    ],
    pairs: [
      { feature: "comments", detail: "Drop a file into a reply." },
      { feature: "approvals", detail: "Approve one exact version of a file." },
      { feature: "short-links", detail: "Share a record’s files with one short link." }
    ]
  },
  anchors: {
    title: "Anchors pin it\nto the exact spot",
    subtitle:
      "Attach a comment, a cursor or an approval to one sentence, picture or button, and keep it there while the page changes.",
    note: "You get the data, rules and React hooks. The screens are yours.",
    handles: {
      title: "Everything behind the pin",
      points: [
        { name: "Lists that reorder", detail: "Pins follow a row by its id, not its position." },
        {
          name: "Ids that change on every load",
          detail: "Generated ids are ignored, so a pin never lands on the wrong element."
        },
        { name: "Resizing and scrolling", detail: "Positions update as the page moves." },
        { name: "Private words", detail: "Text pins keep a fingerprint, never the words themselves." },
        { name: "Unsafe selectors", detail: "Only simple, safe ones are stored." },
        { name: "Your own kinds", detail: "Pin to a map point, a video second or a table cell." }
      ]
    },
    steps: [
      {
        name: "Turn them on",
        detail: "Choose which kinds of spot people can pick.",
        file: "app.ts",
        code: `comments({
  subjects: { page: { canComment } },
  anchors: [elementAnchor(), textAnchor()]
})`,
        highlight: 3
      },
      {
        name: "Save the spot someone picked",
        detail: "From a click, or from selected words.",
        file: "pick.ts",
        code: "const anchor = elementAnchorFor(element, root, point)"
      },
      {
        name: "Draw the pin",
        detail: "The hook follows it as the page moves.",
        file: "pin.tsx",
        code: "const position = useAnchorPosition(thread, rootRef, deployId)"
      }
    ],
    pairs: [
      { feature: "comments", detail: "Start a thread on one line." },
      { feature: "approvals", detail: "Sign off one picture on a page of ten." },
      { feature: "collaboration", detail: "Everyone’s cursor points at the same thing." }
    ]
  },
  collaboration: {
    title: "Write together on the same page",
    subtitle: "See who’s here, follow their cursors and watch edits appear as your team types.",
    note: "You choose which fields people can edit together.",
    handles: {
      title: "What happens when two people type at once?",
      points: [
        { name: "Shared text", detail: "Yjs merges edits, even when two people change the same line." },
        { name: "Live selections", detail: "Show which sentence a teammate is revising." },
        { name: "Multiple tabs", detail: "Show each person once, however many tabs they open." },
        {
          name: "Dropped connections",
          detail: "The room reconnects and retries pending edits while the tab stays open."
        },
        { name: "Permissions", detail: "Decide who can join, who appears and who can edit." },
        { name: "Saved changes", detail: "Tell people when the server has saved their work." },
        { name: "Live cursors", detail: "Share pointer positions without saving them in the document." },
        { name: "Viewers only", detail: "Show who has an invoice open without sharing any editable fields." }
      ]
    },
    steps: [
      {
        name: "Choose what people share",
        detail: "Show viewers on invoices. Let authors edit page titles together.",
        file: "app.ts",
        code: `collaboration({
  subjects: {
    invoice: { presence: true },
    page: {
      presence: { cursors: true },
      sharedFields: { title: "text" },
      canEdit: ({ actor, subjectId }) =>
        pages.canEdit(actor, subjectId)
    }
  }
})`,
        highlight: 2
      },
      {
        name: "Show who’s reading",
        detail: "Join the room from React and show each teammate once.",
        file: "header.tsx",
        code: `const room = rooms.record({
  subjectType: "page",
  subjectId: page.id
})
const { visibleOthers } = useCollaboration(room)`
      },
      {
        name: "Edit the title",
        detail: "Use the Yjs document for shared fields. Wait for the server to confirm the save.",
        file: "title.ts",
        code: `const doc = documentOf(room)
await doc.ready()
if (doc.status().canEdit) {
  doc.transact(({ title }) => {
    title.insert(0, "Draft — ")
  })
  await doc.flush()
}`
      }
    ],
    pairs: [
      { feature: "comments", detail: "Discuss a change alongside the draft." },
      { feature: "anchors", detail: "Attach feedback to a specific passage." },
      { feature: "approvals", detail: "Send the finished draft for review." }
    ]
  },
  approvals: {
    title: "Approvals\nfrom everyone\nwho counts",
    subtitle: "Ask the right people, in the right order. Clients say yes from a link, and nothing ships until they do.",
    note: "You get the data, rules and React hooks. The screens are yours.",
    handles: {
      title: "Everything behind the Approve button",
      points: [
        { name: "Approved, then edited", detail: "A yes belongs to one version. Change it and you ask again." },
        { name: "Any two of three", detail: "One person, everyone, a majority, or the share you choose." },
        {
          name: "Steps that only sometimes apply",
          detail: "Bring in legal when the page makes a claim, and skip it when it doesn’t."
        },
        { name: "Asking for changes", detail: "It goes back to the right person, then returns to where it was." },
        { name: "Publishing too early", detail: "One check on your server refuses until everyone has said yes." },
        { name: "A yes that runs out", detail: "Yearly policies can lapse and ask again." },
        { name: "Who said what, when", detail: "A full history, ready for an audit." },
        { name: "Customers’ own flows", detail: "Let each organization build theirs." }
      ]
    },
    steps: [
      {
        name: "Describe the flow",
        detail: "People in one step answer side by side. The next step waits for them.",
        file: "app.ts",
        code: `workflows({
  flows: {
    "sign-off": {
      name: "Client sign-off",
      steps: [
        {
          key: "reviews",
          requires: [{ group: "legal", count: 2 }, { chosen: "client" }]
        },
        { key: "final", requires: [{ chosen: "lead" }] }
      ]
    }
  },
  groups: { legal: getLegalTeam },
  subjects: {
    design: { flows: ["sign-off"], canStart, canApproveWhenShared }
  }
})`,
        highlight: 1
      },
      {
        name: "Start it on a record",
        detail: "Name the version people are looking at.",
        file: "share.ts",
        code: `await app.api.workflows.start({
  ...design, flow: "sign-off", version: "rev_8",
  approvers: {
    client: [{ name: "Tom Weaver", email }],
    lead: [{ userId: "usr_sam" }]
  }
}, { request })`
      },
      {
        name: "Guard the button that matters",
        detail: "It throws until the flow is approved.",
        file: "publish.ts",
        code: `await app.api.workflows.requireApproval({
  ...design, flow: "sign-off", version: "rev_8"
})`
      }
    ],
    pairs: [
      { feature: "comments", detail: "Say what to change, right where it needs changing." },
      { feature: "short-links", detail: "Send the client one short link to approve from." },
      { feature: "scheduling", detail: "Confirm a booking only after someone says yes." }
    ]
  },
  scheduling: {
    title: "Scheduling without double bookings",
    subtitle: "Calls, classes and rooms, booked in each guest’s own time zone. People reschedule without an account.",
    note: "Data, rules and hooks. You build the screens.",
    handles: {
      title: "Everything behind a booking",
      points: [
        { name: "Time to breathe", detail: "Add a gap after each call, and stop bookings an hour before." },
        { name: "Clock changes", detail: "A 10:00 class stays at 10:00 all year." },
        { name: "Plans that change", detail: "Guests move or cancel from their own link." },
        { name: "Several hosts", detail: "Share calls fairly, or find a time when everyone’s free." },
        { name: "Classes that repeat", detail: "Every Tuesday until June, minus the holidays." },
        { name: "Busy elsewhere", detail: "Times fill up from the calendars you’ve connected." },
        { name: "Rooms", detail: "Two classes never get the same room." },
        { name: "Reminders", detail: "Your app is told when one is due, and never for a cancelled event." }
      ]
    },
    steps: [
      {
        name: "Add the feature",
        detail: "Say who runs calendars, and where else people are busy.",
        file: "app.ts",
        code: `scheduling({
  canManage: ({ actor }) => actor.roles.includes("admin"),
  getBusyTimes: (query) => calendars.busy(query)
})`,
        highlight: 1
      },
      {
        name: "Make something to book",
        detail: "Lengths are in minutes.",
        file: "setup.ts",
        code: `await client.scheduling.createEventType({
  title: "Intro call",
  durationMinutes: 30,
  bufferAfter: 10,
  isPublic: true
})`
      },
      {
        name: "Show the free times",
        detail: "The same hook books one.",
        file: "book.tsx",
        code: "const { days, book } = useAvailability({ eventTypeId, from, to })"
      }
    ],
    pairs: [
      { feature: "short-links", detail: "Print a short link on the poster." },
      { feature: "domains", detail: "Take bookings on your own address." },
      { feature: "approvals", detail: "Hold a booking until someone says yes." }
    ]
  },
  "short-links": {
    title: "Short links that\nknow who to let in",
    subtitle:
      "Share any record or page with a short address. Decide who can open it, for how long, and see every click.",
    note: "You get the data, rules and React hooks. The screens are yours.",
    handles: {
      title: "Everything behind the redirect",
      points: [
        { name: "Codes nobody can guess", detail: "Random by default, or a word you choose." },
        { name: "Links that end", detail: "After a date, or the moment you turn them off." },
        { name: "No clues for strangers", detail: "A dead link never says whether it was real." },
        { name: "Safe addresses only", detail: "Script and file links are refused." },
        { name: "People who leave", detail: "A company’s links stay with the company." },
        { name: "Your own data", detail: "Store what a link allows, like commenting or approving." },
        { name: "Milestones", detail: "Get told at 100 clicks, or 10,000." },
        { name: "Private counts", detail: "No IP addresses or user agents are kept." }
      ]
    },
    steps: [
      {
        name: "Say what can be shared",
        detail: "And where each record lives in your app.",
        file: "app.ts",
        code: `shortLinks({
  subjects: {
    invoice: {
      url: ({ subjectId }) => \`/invoices/\${subjectId}\`,
      canShare: canEditInvoice
    }
  }
})`,
        highlight: 1
      },
      {
        name: "Route the path",
        detail: "Links open at /s, served by the same handler.",
        file: "routes.ts",
        code: "export const GET = (request) => app.handler(request)"
      },
      {
        name: "Build your share dialog",
        detail: "List, make and turn off links.",
        file: "share.tsx",
        code: "const { links } = shortLinksRepository.views.useLinks(invoice)"
      }
    ],
    pairs: [
      { feature: "comments", detail: "Let a link’s reader leave a comment." },
      { feature: "approvals", detail: "Send one link and get a yes back." },
      { feature: "domains", detail: "Links on every customer’s own address." }
    ]
  },
  domains: {
    title: "Give every customer their own domain",
    subtitle:
      "Customers connect an address they own, or pick one under yours. Records, checks and certificates take care of themselves.",
    note: "You get the data, rules and React hooks. The screens are yours.",
    handles: {
      title: "Everything behind the address bar",
      points: [
        { name: "Somebody else’s domain", detail: "Only the organization that proves it owns a domain can use it." },
        { name: "Records that take a day", detail: "Checks keep running, so nobody has to press refresh." },
        { name: "The wrong value", detail: "Your customer sees which record is missing." },
        { name: "Certificates", detail: "Issued and renewed for every address." },
        { name: "One main address", detail: "The first live domain becomes primary, and you can change it." },
        { name: "Names like admin and www", detail: "Held back from day one, along with any you add." },
        { name: "Customers who leave", detail: "One call removes all of their domains." },
        { name: "Whose site is this?", detail: "Look up any address and get its organization." }
      ]
    },
    steps: [
      {
        name: "Set your zone",
        detail: "And the provider that issues certificates.",
        file: "app.ts",
        code: `domains({
  subdomains: { zone: "yourapp.com" },
  custom: { provider: cloudflareHostnames(cloudflare) }
})`,
        highlight: 1
      },
      {
        name: "Add a customer’s domain",
        detail: "You get back the records to show them.",
        file: "settings.ts",
        code: `await client.domains.add({ kind: "custom", hostname: "help.acme.com" })`
      },
      {
        name: "Show how it’s going",
        detail: "The list updates as checks pass.",
        file: "settings.tsx",
        code: "const { domains, calls } = domainsRepository.views.useDomains()\nconst { mutateAsync: check } = domainsRepository.useCheckDomain()"
      }
    ],
    pairs: [
      { feature: "short-links", detail: "Short links on each customer’s own name." },
      { feature: "scheduling", detail: "Booking pages at an address guests know." },
      { feature: "webhooks", detail: "Hear when a domain goes live or stops working." }
    ]
  },
  webhooks: {
    title: "Webhooks for everything your app does",
    subtitle: "A booking, an approval, a new comment. Send any of it to the tools you already use, signed and retried.",
    note: "You get signing, retries and a log. You pick the events.",
    handles: {
      title: "Everything behind the POST",
      points: [
        { name: "Saved with the change", detail: "An event is stored in the same write, so a crash can’t lose it." },
        { name: "Proof it’s from you", detail: "Each request is signed, and old ones are refused." },
        { name: "The same event twice", detail: "Every event has an id, so receivers can skip repeats." },
        { name: "Only what they asked for", detail: "Each endpoint picks its events." },
        { name: "A slow receiver", detail: "One bad endpoint never holds up the others." },
        {
          name: "Endpoints that stay broken",
          detail: "Your app hears about it, so you can tell the owner. After three days they’re paused."
        },
        { name: "Customers’ own endpoints", detail: "Let each organization add theirs." },
        {
          name: "Queues too",
          detail: "Customers can get events in their own queue at Cloudflare, Amazon or Azure."
        },
        { name: "A test first", detail: "Send a realistic test event before the first real one." },
        {
          name: "Webhooks that come in",
          detail: "From Stripe, GitHub or a customer’s shop. Each is checked and saved, and retried if your code fails."
        }
      ]
    },
    steps: [
      {
        name: "Add the feature",
        detail: "It already knows every event from the others.",
        file: "app.ts",
        code: `features: [
  comments(commentOptions),
  webhooks({ encryptionKey: env.WEBHOOKS_KEY })
]`,
        highlight: 3
      },
      {
        name: "Add an endpoint",
        detail: "Pick the events it should get. You get back the secret that signs them.",
        file: "setup.ts",
        code: `const { secret } = await app.api.webhooks.create({
  url: "https://billing.harbor.example/hooks",
  events: ["run.approved", "booking.confirmed", "file.uploaded"]
}, { request })`
      },
      {
        name: "Check it on the other side",
        detail: "One function checks the signature and the time.",
        file: "receiver.ts",
        code: "const event = await verifyWebhook(request, env.WEBHOOK_SECRET)"
      }
    ],
    pairs: [
      { feature: "approvals", detail: "Start the invoice when the client says yes." },
      { feature: "scheduling", detail: "Put each booking in the team calendar." },
      { feature: "attachments", detail: "Scan every new file as it arrives." }
    ]
  }
}
