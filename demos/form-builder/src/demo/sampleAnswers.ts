import type { AnswerValues } from "../answers/answerValues"
import type { PhotoName } from "./samplePhotos"

/** One sample answer, and how long ago it arrived. */
export interface SampleAnswer {
  hoursAgo: number
  /** The short link it came by. */
  via?: string
  values: AnswerValues
  photo?: PhotoName
  /** What an answer was before it was changed, and how long ago that was. */
  change?: { questionId: string; before: string; hoursAgo: number }
}

type Row = readonly [
  thing: string,
  kind: "kitchen" | "lamp" | "clothes" | "bike" | "other",
  wrong: string,
  love: number,
  name: string,
  via: "library" | "january" | "door" | "whats-broken" | null,
  hoursAgo: number,
  /** Whether they want to hear about the next one. */
  news: 0 | 1,
  photo?: PhotoName
]

const things: readonly Row[] = [
  [
    "My gran’s toaster",
    "kitchen",
    "Only toasts one side, and the lever won’t stay down.",
    4,
    "Priya Nair",
    "library",
    0.6,
    1,
    "toaster"
  ],
  ["Bear with one ear", "clothes", "The ear came off and a paw is thin.", 5, "Tom Becker", "january", 4.2, 1, "bear"],
  ["Desk lamp", "lamp", "Flickers when you move the arm.", 3, "Lucía Ortega", "january", 8.4, 0, "desk-lamp"],
  ["Kitchen radio", "kitchen", "Hums, but no stations.", 4, "Jonah Reed", "door", 22, 1, "radio"],
  ["Red bicycle", "bike", "The back brake rubs.", 5, "Mei Tanaka", "library", 25, 1, "bicycle"],
  ["Yellow kettle", "kitchen", "Switches off too early.", 2, "Sam Whitlock", "january", 31, 0, "kettle"],
  ["Rain jacket", "clothes", "The zip is stuck halfway.", 3, "Fatima Haddad", "whats-broken", 33, 1, "jacket"],
  ["Headphones", "other", "The headband snapped.", 4, "Owen Clarke", "january", 34, 1, "headphones"],
  ["Alarm clock", "other", "Rings an hour late.", 3, "Nora Finch", "door", 50, 0],
  ["Floor lamp", "lamp", "The switch is loose.", 3, "Ben Oduya", "library", 53, 1],
  ["Food mixer", "kitchen", "Smells hot after a minute.", 4, "Grace Lind", "january", 58, 1],
  ["Knitted jumper", "clothes", "A hole at the elbow.", 5, "Hugo Martins", "library", 74, 1],
  ["Folding bike", "bike", "The hinge won’t lock.", 4, "Iris Chen", "whats-broken", 79, 0],
  ["Coffee grinder", "kitchen", "Turns, but nothing comes out.", 4, "Luis Romero", "january", 96, 1],
  ["Music box", "other", "Stops after three notes.", 5, "Hannah Weiss", "library", 101, 1],
  ["Waffle iron", "kitchen", "Only one side gets warm.", 3, "Dev Patel", "january", 105, 0],
  ["Reading lamp", "lamp", "It has no plug anymore.", 3, "Clara Dunn", "door", 123, 1],
  ["Stuffed rabbit", "clothes", "Lost an eye.", 5, "Yuki Sato", "library", 128, 1],
  ["Hand blender", "kitchen", "Works when you hold the button hard.", 2, "Peter Novak", "january", 146, 0],
  ["Winter coat", "clothes", "The lining is torn.", 4, "Amara Okafor", "library", 150, 1],
  ["Record player", "other", "Plays too slowly.", 5, "Felix Grant", "january", 154, 1],
  ["Kitchen scale", "kitchen", "Says everything weighs 2 kilos.", 3, "Marta Kowalska", "door", 171, 0],
  ["Bedside lamp", "lamp", "Goes off when you touch it.", 4, "Eli Morgan", "january", 176, 1],
  ["Child’s bike", "bike", "The chain falls off.", 4, "Sofia Rossi", "library", 195, 1],
  ["Toaster oven", "kitchen", "The door won’t close.", 3, "Karim Aziz", "january", 199, 0],
  ["Denim jacket", "clothes", "Two buttons are missing.", 4, "Lena Fischer", "library", 219, 1],
  ["Iron", "kitchen", "Leaks on everything.", 1, "Paul Hughes", null, 224, 0],
  ["String lights", "lamp", "Half of them are dark.", 4, "Zoe Martin", "january", 243, 1],
  ["Mountain bike", "bike", "Skips when I change gear.", 5, "Andre Silva", "library", 249, 1],
  ["Rice cooker", "kitchen", "Burns the bottom.", 4, "Linh Tran", "january", 268, 1],
  ["Backpack", "clothes", "One strap came loose.", 3, "Oscar Berg", "door", 273, 0],
  ["Electric kettle", "kitchen", "The lid flies open.", 2, "Ruth Cole", "january", 291, 0],
  ["Desk fan", "other", "Rattles and leans to one side.", 2, "Ivan Petrov", "library", 297, 1],
  ["Doll with a dress", "clothes", "Her arm fell off.", 5, "Emma Wilson", "door", 315, 1],
  ["Sandwich press", "kitchen", "The light is on, but it stays cold.", 3, "Noah Adams", "january", 320, 0],
  ["Lantern", "lamp", "The battery door is broken.", 4, "Ines Lopez", "library", 324, 1],
  ["Slow cooker", "kitchen", "The knob turns around and around.", 1, "Ali Demir", null, 339, 0],
  ["Wool blanket", "clothes", "Moths found it first.", 5, "Joan Bell", "whats-broken", 345, 1]
]

const addressOf = (name: string) =>
  `${name
    .split(" ")[0]!
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()}@example.com`

export const repairAnswers: readonly SampleAnswer[] = things.map(
  ([thing, kind, wrong, love, name, via, hoursAgo, news, photo], at) => ({
    hoursAgo,
    ...(via ? { via } : {}),
    ...(photo ? { photo } : {}),
    ...(at === 0 ? { change: { questionId: "q_wrong", before: "Only toasts one side.", hoursAgo: 0.2 } } : {}),
    values: {
      q_thing: [thing],
      q_kind: [`o_${kind}`],
      q_wrong: [wrong],
      q_love: [String(love)],
      q_name: [name],
      q_email: [addressOf(name)],
      ...(news ? { q_news: ["yes"] } : {})
    }
  })
)

type Skill = "lamps" | "clothes" | "tea"

const volunteers: readonly (readonly [name: string, days: readonly number[], ...skills: Skill[]])[] = [
  ["Hugo Martins", [1], "lamps"],
  ["Rosa Silva", [1, 2], "clothes"],
  ["Tariq Ali", [2], "lamps"],
  ["Wendy Marsh", [1, 2, 3], "clothes", "tea"],
  ["Jin Park", [3], "lamps", "tea"],
  ["Beth Lowe", [2, 3], "clothes"],
  ["Marco Bianchi", [1], "tea"],
  ["Sara Holm", [1, 3], "clothes"],
  ["Deniz Kaya", [2], "lamps", "clothes"],
  ["Greta Olsen", [3], "tea"],
  ["Will Turner", [1, 2], "lamps"],
  ["Anya Volkova", [2], "clothes"]
]

export const volunteerAnswers: readonly SampleAnswer[] = volunteers.map(([name, days, ...skills], at) => ({
  hoursAgo: 2 + at * 41,
  values: {
    q_name: [name],
    q_days: days.map((day) => `o_day${day}`),
    q_skills: skills.map((skill) => `o_${skill}`),
    q_email: [addressOf(name)]
  }
}))

const firstNames =
  "Ana Ben Carla Dan Ella Finn Gita Hans Ida Jack Kira Leo Mona Nils Olga Pia Quentin Rita Stan Tina".split(" ")
const lastNames = "Archer Bloom Castle Drake Ellis Frost Grove Hart Irwin Jones Knight".split(" ")

/** Everyone who left their address. Every first name with every last name, 214 of them. */
export const newsAnswers: readonly SampleAnswer[] = lastNames
  .flatMap((last) => firstNames.map((first) => `${first} ${last}`))
  .slice(0, 214)
  .map((name, at) => ({
    hoursAgo: 20 + at * 27,
    values: { q_name: [name], q_email: [`${name.toLowerCase().replace(" ", ".")}@example.com`] }
  }))

const remarks = [
  "The person who helped me explained everything.",
  "I had to wait a bit, but the tea was good.",
  "My lamp is back on my desk.",
  "More chairs, please.",
  "I learned to solder!"
]

/** What the answer at a place in the list says, so answers differ without being random. The first choice that fits wins. */
const pickAt = (at: number, choices: readonly { every: number; on: number; says: string }[], otherwise: string) =>
  choices.find(({ every, on }) => at % every === on)?.says ?? otherwise

const fixedChoices = [
  { every: 5, on: 3, says: "o_partly" },
  { every: 7, on: 6, says: "o_no" }
]
const visitChoices = [
  { every: 6, on: 5, says: "3" },
  { every: 3, on: 1, says: "4" }
]

/** From after the last repair day. The form closed three weeks ago. */
export const visitAnswers: readonly SampleAnswer[] = Array.from({ length: 57 }, (_, at) => {
  const remark = at % 4 === 0 ? remarks[(at / 4) % remarks.length] : undefined
  return {
    hoursAgo: 24 * 24 + at * 5,
    values: {
      q_fixed: [pickAt(at, fixedChoices, "o_yes")],
      q_visit: [pickAt(at, visitChoices, "5")],
      ...(remark ? { q_more: [remark] } : {})
    }
  }
})

const singers =
  "Nina Berg,Otis Lane,Paula Reyes,Kofi Mensah,Maeve Quinn,Lars Holt,Tess Vogel,Arun Rao,Molly Shaw,Dario Conti,Ingrid Dahl,Ravi Menon"

export const choirAnswers: readonly SampleAnswer[] = singers.split(",").map((name, at) => ({
  hoursAgo: 5 + at * 30,
  values: { q_name: [name], q_email: [addressOf(name)], q_voice: [`o_${["high", "low", "middle", "unsure"][at % 4]}`] }
}))

/** The short links to the first form, and how often each was opened. */
export const sampleLinks: { code: string; name: string; clicks: number; beside?: string }[] = [
  { code: "whats-broken", name: "Main short link", clicks: 11 },
  { code: "january", name: "January newsletter", clicks: 96 },
  {
    code: "library",
    name: "Library poster",
    clicks: 41,
    beside: "Tell us what you’re bringing"
  },
  { code: "door", name: "Café door", clicks: 22 }
]
