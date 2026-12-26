// A music studio in a busy week. Its dates are written for the week of `monday`, and move to the week the app first
// starts in.
import type { WeeklyHours } from "@better-apps/scheduling"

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

const day: WeeklyHours["MO"] = [
  ["09:00", "12:30"],
  ["13:30", "17:00"]
]
export const hours: WeeklyHours = { MO: day, TU: day, WE: day, TH: day, FR: day }

/** The days Ada works other hours. */
export const adaChanges = [
  { from: "2027-01-22", to: "2027-01-22", hours: [["09:00", "12:30"]] as const },
  { from: "2027-02-01", to: "2027-02-01", hours: [], note: "Teacher training" },
  { from: "2027-02-15", to: "2027-02-21", hours: [], note: "Half-term" }
]

const annex = "The Annex, 4 Mill Lane"
const mainRoom = "18 Hollis Street"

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
    id: "trial-lesson",
    title: "Trial lesson",
    description: "Try guitar or drums before you sign up.",
    durationMinutes: 30,
    hosts: ["omar"],
    location: annex,
    isLocationPublic: true,
    minimumBookingNotice: 720,
    requiresConfirmation: true
  },
  {
    id: "piano-lesson",
    title: "Piano lesson",
    description: "One lesson, or the same time each week.",
    durationMinutes: 45,
    intervalMinutes: 30,
    hosts: ["ada"],
    location: mainRoom,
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
  }
] as const satisfies {
  id: string
  title: string
  description: string
  durationMinutes: number
  intervalMinutes?: number
  hosts: HostName[]
  availabilityMethod?: "maxAvailability" | "collective"
  location: string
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
  { at: "2027-01-12T09:30", eventType: "intro-call", name: "Julia Novak", host: "omar", via: "intro" },
  { at: "2027-01-12T10:00", eventType: "piano-lesson", name: "Priya Nair" },
  { at: "2027-01-12T11:00", eventType: "trial-lesson", name: "June Tanaka", via: "trial" },
  { at: "2027-01-12T14:00", eventType: "piano-lesson", name: "Theo Marsh" },
  { at: "2027-01-12T15:00", eventType: "piano-lesson", name: "Hannah Weiss" },
  { at: "2027-01-13T10:00", eventType: "piano-lesson", name: "Jonas Berg" },
  { at: "2027-01-13T11:30", eventType: "intro-call", name: "Sara Lind", host: "grace", via: "intro" },
  { at: "2027-01-13T14:00", eventType: "trial-lesson", name: "Diego Ruiz", isRequest: true, via: "trial" },
  { at: "2027-01-13T16:00", eventType: "piano-lesson", name: "Sam Reyes" },
  { at: "2027-01-14T09:30", eventType: "intro-call", name: "Emma Ruiz", host: "ada" },
  { at: "2027-01-14T10:30", eventType: "piano-lesson", name: "Arthur Blake" },
  { at: "2027-01-14T15:00", eventType: "parent-meeting", name: "Nia Brooks" },
  { at: "2027-01-15T10:00", eventType: "piano-lesson", name: "Leo Park" },
  { at: "2027-01-15T14:00", eventType: "trial-lesson", name: "Ravi Shah", isRequest: true },
  { at: "2027-01-19T10:00", eventType: "piano-lesson", name: "Priya Nair" },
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
  location: string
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
  /** How many people there are on each date that isn't cancelled, regulars and all. */
  seats?: number[]
  /** Who waits for a seat, once a date is full. */
  waiting?: { at: string; names: string[] }
}

export const classes: SampleClass[] = [
  {
    id: "beginner-guitar",
    title: "Beginner guitar",
    description: "Chords, strumming and a first song.",
    host: "grace",
    location: annex,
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
    seats: [9, 12, 8, 12, 7, 7, 6, 7, 6, 6, 6, 6, 5, 6, 5, 5],
    waiting: { at: "2027-01-21T18:00", names: ["Ravi Shah", "Diego Ruiz", "Mira Chen"] }
  },
  {
    id: "music-theory",
    title: "Music theory",
    description: "Read, write and hear what makes a tune work.",
    host: "ada",
    location: mainRoom,
    start: "2027-01-11T17:00",
    durationMinutes: 60,
    recurrence: "FREQ=WEEKLY;BYDAY=MO;COUNT=11",
    excludedDates: ["2027-02-15"],
    capacity: 10,
    hasWaitlist: false,
    question: "",
    bookedAsWhole: true,
    closesAt: "2027-01-25T17:00",
    cancelled: [{ at: "2027-02-01T17:00", reason: "Teacher training" }],
    regulars: 7
  },
  {
    id: "drum-circle",
    title: "Drum circle",
    description: "Bring your hands. We have the drums.",
    host: "omar",
    location: annex,
    start: "2027-01-16T11:00",
    durationMinutes: 60,
    recurrence: "FREQ=WEEKLY;BYDAY=SA;COUNT=12",
    excludedDates: [],
    capacity: 14,
    hasWaitlist: false,
    question: "",
    bookedAsWhole: false,
    cancelled: [],
    regulars: 5,
    seats: [11, 10, 9, 9, 8, 8, 7, 7, 6, 6, 5, 5]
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
