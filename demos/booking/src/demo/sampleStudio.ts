// A music studio in a busy week. Its dates are written for the week of `monday`, and move to the week the app first
// starts in.
import type { DateOverride, WeeklyHours } from "@better-apps/scheduling"

export const monday = "2027-01-11"
export const timeZone = "Europe/London"

export const studio = { name: "Hollis Street Music", slug: "hollis-street" }

export type HostName = "ada" | "grace" | "omar"

export const hosts: { id: HostName; name: string; email: string; role: "owner" | "admin" | "member" }[] = [
  { id: "ada", name: "Ada Lovelace", email: "ada@example.com", role: "owner" },
  { id: "grace", name: "Grace Hopper", email: "grace@example.com", role: "admin" },
  { id: "omar", name: "Omar Haddad", email: "omar@example.com", role: "member" }
]

export const domains = [
  { hostname: "book.hollisstreet.example.com", isPrimary: true },
  { hostname: "lessons.hollisstreet.example.com" },
  { label: "hollis-street" }
]

/** Some days with other hours, or none. */
export type Changes = Extract<DateOverride, { from: string }>

/** The same hours on every weekday, with an hour off for lunch. */
const weekdaysUntil = (end: string): WeeklyHours => {
  const day: WeeklyHours["MO"] = [
    ["09:00", "12:30"],
    ["13:30", end]
  ]
  return { MO: day, TU: day, WE: day, TH: day, FR: day }
}

export const hours: Record<HostName, WeeklyHours> = {
  ada: weekdaysUntil("17:00"),
  grace: weekdaysUntil("17:30"),
  omar: weekdaysUntil("17:00")
}

const halfTerm: Changes = { from: "2027-02-15", to: "2027-02-21", hours: [], note: "half-term" }

/** The days Ada works other hours. */
export const adaChanges: Changes[] = [
  { from: "2027-01-22", to: "2027-01-22", hours: [["09:00", "12:30"]] },
  { from: "2027-02-01", to: "2027-02-01", hours: [], note: "Teacher training" },
  halfTerm
]

export interface SampleRoom {
  /** What its photo is called too. */
  id: string
  name: string
  people: number
}

const open = (day: [string, string], saturday: [string, string]): WeeklyHours => ({
  MO: [day],
  TU: [day],
  WE: [day],
  TH: [day],
  FR: [day],
  SA: [saturday]
})

export const locations = [
  {
    id: "hollis-street",
    name: "Hollis Street",
    address: "18 Hollis Street, London N1 4QT",
    directions: "Ring the bell marked Music",
    hours: open(["09:00", "19:00"], ["09:00", "14:00"]),
    changes: [halfTerm],
    rooms: [
      { id: "piano-room", name: "Piano room", people: 3 },
      { id: "studio", name: "Studio", people: 12 },
      { id: "practice-room", name: "Practice room", people: 3 }
    ]
  },
  {
    id: "the-annex",
    name: "The Annex",
    address: "4 Mill Lane, London N1 6BD",
    directions: "Through the teal double doors",
    hours: open(["10:00", "21:00"], ["10:00", "18:00"]),
    changes: [
      { from: "2027-01-23", to: "2027-01-23", hours: [["10:00", "13:00"]], note: "student concert" },
      halfTerm,
      { from: "2027-03-26", to: "2027-03-30", hours: [], note: "Easter" }
    ],
    rooms: [
      { id: "hall", name: "Hall", people: 16 },
      { id: "drum-room", name: "Drum room", people: 4 },
      { id: "booth", name: "Booth", people: 2 }
    ]
  }
] as const satisfies {
  id: string
  name: string
  address: string
  directions: string
  hours: WeeklyHours
  changes: Changes[]
  rooms: SampleRoom[]
}[]

export type RoomName = (typeof locations)[number]["rooms"][number]["id"]

/** The newest is first on its booking page, so the ones most people want are last. */
export const eventTypes = [
  {
    id: "intro-call",
    title: "Intro call",
    description: "A video call to find the right teacher for you.",
    durationMinutes: 15,
    hosts: ["ada", "grace", "omar"],
    availabilityMethod: "maxAvailability",
    location: "Video call",
    isLocationPublic: true,
    minimumBookingNotice: 240,
    maxPerDay: 3,
    canAddFiles: true
  },
  {
    id: "recording-session",
    title: "Recording session",
    description: "Take home a finished track.",
    durationMinutes: 120,
    intervalMinutes: 30,
    hosts: ["grace"],
    room: "booth",
    isLocationPublic: true,
    minimumBookingNotice: 1440,
    maxPerDay: 1
  },
  {
    id: "trial-lesson",
    title: "Trial lesson",
    description: "Try guitar or drums first.",
    durationMinutes: 30,
    hosts: ["omar"],
    room: "drum-room",
    isLocationPublic: true,
    minimumBookingNotice: 720,
    requiresConfirmation: true
  },
  {
    id: "guitar-lesson",
    title: "Guitar lesson",
    description: "Any level, bring your own or borrow one.",
    durationMinutes: 45,
    intervalMinutes: 30,
    hosts: ["grace"],
    room: "practice-room",
    isLocationPublic: true,
    minimumBookingNotice: 720,
    recurrence: "FREQ=WEEKLY",
    maxOccurrences: 10
  },
  {
    id: "piano-lesson",
    title: "Piano lesson",
    description: "Once, or the same time each week.",
    durationMinutes: 45,
    intervalMinutes: 30,
    hosts: ["ada"],
    room: "piano-room",
    isLocationPublic: true,
    minimumBookingNotice: 720,
    recurrence: "FREQ=WEEKLY",
    maxOccurrences: 10
  },
  {
    id: "parent-meeting",
    title: "Parent meeting",
    description: "A video call about how lessons are going.",
    durationMinutes: 30,
    hosts: ["ada", "grace"],
    availabilityMethod: "collective",
    location: "Video call",
    minimumBookingNotice: 720,
    isPublic: false
  },
  {
    id: "drum-lesson",
    title: "Drum lesson",
    description: "For people who’ve had a trial lesson.",
    durationMinutes: 45,
    intervalMinutes: 15,
    hosts: ["omar"],
    room: "drum-room",
    isLocationPublic: true,
    minimumBookingNotice: 720,
    requiresConfirmation: true,
    isPublic: false
  }
] as const satisfies {
  id: string
  title: string
  description: string
  durationMinutes: number
  intervalMinutes?: number
  hosts: HostName[]
  availabilityMethod?: "maxAvailability" | "collective"
  location?: string
  room?: RoomName
  isLocationPublic?: boolean
  minimumBookingNotice: number
  maxPerDay?: number
  requiresConfirmation?: boolean
  recurrence?: string
  maxOccurrences?: number
  canAddFiles?: boolean
  isPublic?: boolean
}[]

export type EventTypeName = (typeof eventTypes)[number]["id"]

export interface SampleBooking {
  at: string
  eventType: EventTypeName
  name: string
  /** Who takes it, where hosts take turns. */
  host?: HostName
  /** Whether the guest asked for it, and a host still has to answer. */
  isRequest?: boolean
  /** The code of the short link they came from. */
  via?: string
}

export const bookings: SampleBooking[] = [
  { at: "2027-01-11T09:30", eventType: "intro-call", name: "Kofi Mensah", host: "ada", via: "intro" },
  { at: "2027-01-11T11:30", eventType: "piano-lesson", name: "Tom Okafor" },
  { at: "2027-01-11T14:00", eventType: "guitar-lesson", name: "Jonas Berg" },
  { at: "2027-01-12T09:30", eventType: "intro-call", name: "Julia Novak", host: "omar", via: "intro" },
  { at: "2027-01-12T09:30", eventType: "guitar-lesson", name: "Elena Rossi" },
  { at: "2027-01-12T10:00", eventType: "piano-lesson", name: "Priya Nair" },
  { at: "2027-01-12T10:30", eventType: "guitar-lesson", name: "Ben Carter" },
  { at: "2027-01-12T11:00", eventType: "trial-lesson", name: "June Tanaka", via: "trial" },
  { at: "2027-01-12T11:30", eventType: "piano-lesson", name: "Tom Okafor" },
  { at: "2027-01-12T11:45", eventType: "drum-lesson", name: "Chloe Martin" },
  { at: "2027-01-12T13:30", eventType: "guitar-lesson", name: "Alma Reyes" },
  { at: "2027-01-12T14:00", eventType: "piano-lesson", name: "Theo Marsh" },
  { at: "2027-01-12T14:00", eventType: "drum-lesson", name: "Leo Park" },
  { at: "2027-01-12T14:30", eventType: "guitar-lesson", name: "Dev Patel" },
  { at: "2027-01-12T15:00", eventType: "piano-lesson", name: "Hannah Weiss" },
  { at: "2027-01-12T15:15", eventType: "drum-lesson", name: "Nia Brooks", isRequest: true },
  { at: "2027-01-12T15:30", eventType: "recording-session", name: "Sam Reyes" },
  { at: "2027-01-13T10:00", eventType: "piano-lesson", name: "Jonas Berg" },
  { at: "2027-01-13T11:30", eventType: "intro-call", name: "Sara Lind", host: "grace", via: "intro" },
  { at: "2027-01-13T14:00", eventType: "trial-lesson", name: "Diego Ruiz", isRequest: true, via: "trial" },
  { at: "2027-01-13T14:00", eventType: "recording-session", name: "Mira Chen" },
  { at: "2027-01-13T16:00", eventType: "piano-lesson", name: "Sam Reyes" },
  { at: "2027-01-14T09:30", eventType: "intro-call", name: "Emma Ruiz", host: "ada" },
  { at: "2027-01-14T10:30", eventType: "piano-lesson", name: "Arthur Blake" },
  { at: "2027-01-14T15:00", eventType: "parent-meeting", name: "Nia Brooks" },
  { at: "2027-01-15T10:00", eventType: "piano-lesson", name: "Leo Park" },
  { at: "2027-01-15T14:00", eventType: "trial-lesson", name: "Ravi Shah", isRequest: true },
  { at: "2027-01-19T10:00", eventType: "piano-lesson", name: "Priya Nair" },
  { at: "2027-01-19T10:30", eventType: "guitar-lesson", name: "Ben Carter" },
  { at: "2027-01-19T14:00", eventType: "trial-lesson", name: "Emma Ruiz", isRequest: true, via: "trial" },
  { at: "2027-01-20T10:00", eventType: "piano-lesson", name: "Jonas Berg" },
  { at: "2027-01-20T14:30", eventType: "trial-lesson", name: "Sara Lind", isRequest: true },
  { at: "2027-01-21T09:30", eventType: "intro-call", name: "Tom Okafor", host: "grace", via: "intro" },
  { at: "2027-01-21T15:00", eventType: "piano-lesson", name: "Hannah Weiss" }
]

/** Mira's piano lessons, on Mondays since December. She missed two, and Ada asks to move another. */
export const weekly = {
  name: "Mira Chen",
  start: "2026-12-14T10:30",
  weeks: 7,
  missed: [
    { at: "2026-12-28T10:30", on: "2026-12-26T12:00", reason: "Away for the holidays" },
    { at: "2027-01-04T10:30", on: "2027-01-04T08:00", reason: "Home with a cold" }
  ],
  move: { from: "2027-01-18T10:30", to: "2027-01-20T11:30", comment: "I’m at a rehearsal that Monday." }
}

export interface SampleClass {
  id: string
  title: string
  description: string
  host: HostName
  room: RoomName
  /** The dates that are in another one. */
  elsewhere?: { at: string; room: RoomName }[]
  start: string
  durationMinutes: number
  recurrence: string
  /** The days in between with no class. */
  excludedDates: string[]
  capacity: number
  hasWaitlist: boolean
  question: string
  bookedAsWhole: boolean
  /** Until when people can sign up for the whole class. */
  closesAt?: string
  cancelled: { at: string; reason: string }[]
  /** How many come to all of its dates. */
  regulars: number
  /** How many people there are on the first dates that aren’t cancelled, regulars and all. */
  seats?: number[]
  /** Who waits for a seat, once a date is full. */
  waiting?: { at: string; names: string[] }
}

/** What's the same for the small classes that people have joined for the whole winter. */
const winter = {
  recurrence: "FREQ=WEEKLY;BYDAY=TU;COUNT=11",
  excludedDates: ["2027-02-16"],
  hasWaitlist: false,
  question: "",
  bookedAsWhole: true,
  cancelled: []
}

export const classes: SampleClass[] = [
  {
    id: "beginner-guitar",
    title: "Beginner guitar",
    description: "Chords, strumming and a first song.",
    host: "grace",
    room: "hall",
    start: "2027-01-12T18:00",
    durationMinutes: 90,
    recurrence: "FREQ=WEEKLY;BYDAY=TU,TH;COUNT=18",
    excludedDates: ["2027-02-16", "2027-02-18"],
    capacity: 12,
    hasWaitlist: true,
    question: "Do you have a guitar?",
    bookedAsWhole: false,
    cancelled: [],
    regulars: 5,
    seats: [9, 12, 8, 12, 7, 7, 6, 6],
    waiting: { at: "2027-01-21T18:00", names: ["Ravi Shah", "Diego Ruiz", "Mira Chen"] }
  },
  {
    id: "music-theory",
    title: "Music theory",
    description: "Read, write and hear what makes a tune work.",
    host: "ada",
    room: "studio",
    elsewhere: [{ at: "2027-02-08T17:00", room: "hall" }],
    start: "2027-01-11T17:00",
    durationMinutes: 60,
    recurrence: "FREQ=WEEKLY;BYDAY=MO;COUNT=13",
    excludedDates: ["2027-02-15", "2027-03-29"],
    capacity: 12,
    hasWaitlist: false,
    question: "",
    bookedAsWhole: true,
    closesAt: "2027-01-25T17:00",
    cancelled: [{ at: "2027-02-01T17:00", reason: "Teacher training" }],
    regulars: 9
  },
  {
    id: "drum-circle",
    title: "Drum circle",
    description: "Bring your hands. We have the drums.",
    host: "omar",
    room: "hall",
    start: "2027-01-16T11:00",
    durationMinutes: 60,
    recurrence: "FREQ=WEEKLY;BYDAY=SA;COUNT=12",
    excludedDates: ["2027-02-20", "2027-03-27"],
    capacity: 14,
    hasWaitlist: false,
    question: "",
    bookedAsWhole: false,
    cancelled: [],
    regulars: 5,
    seats: [11, 10, 9, 8, 7, 6]
  },
  {
    ...winter,
    id: "little-drums",
    title: "Little drums",
    description: "Rhythm games for under-fives.",
    host: "omar",
    room: "hall",
    start: "2027-01-12T10:00",
    durationMinutes: 45,
    capacity: 10,
    regulars: 7
  },
  {
    ...winter,
    id: "lunch-ukulele",
    title: "Lunch ukulele",
    description: "Four strings and three chords, in your lunch break.",
    host: "grace",
    room: "studio",
    start: "2027-01-12T12:30",
    durationMinutes: 45,
    capacity: 12,
    regulars: 8
  },
  {
    ...winter,
    id: "kids-choir",
    title: "Kids’ choir",
    description: "Songs in two parts, for ages 7 to 11.",
    host: "ada",
    room: "studio",
    start: "2027-01-12T16:00",
    durationMinutes: 60,
    capacity: 12,
    regulars: 10
  },
  {
    ...winter,
    id: "samba-band",
    title: "Samba band",
    description: "Learn a part, then play it loud.",
    host: "omar",
    room: "hall",
    start: "2027-01-12T16:30",
    durationMinutes: 60,
    capacity: 16,
    regulars: 12
  }
]

/** Who comes to classes, the regulars first. */
export const classPeople = [
  "June Tanaka",
  "Arthur Blake",
  "Nia Brooks",
  "Theo Marsh",
  "Priya Nair",
  "Jonas Berg",
  "Kofi Mensah",
  "Alma Reyes",
  "Ben Carter",
  "Chloe Martin",
  "Dev Patel",
  "Elena Rossi"
]

/** What people answer a class's question with, one after another. */
export const answers = ["Yes", "No, I’d like to borrow one", "Yes"]

export const links = [
  { code: "intro", goesTo: "intro-call", sharedOn: "Instagram", clicks: 388 },
  { code: "trial", goesTo: "trial-lesson", sharedOn: "School website", clicks: 251 },
  { code: "guitar", goesTo: "beginner-guitar", sharedOn: "Library poster", clicks: 214 },
  { code: "drums", goesTo: "drum-circle", sharedOn: "Café flyers", clicks: 167 },
  { code: "theory", goesTo: "music-theory", sharedOn: "Newsletter", clicks: 96 }
]
