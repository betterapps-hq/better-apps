import { describe, expect, it } from "vite-plus/test"
import { listNames, sayWhat, sayWhatBriefly } from "./listNames"

const people = ["Ada Lovelace", "Grace Hopper", "Alan Turing", "Katherine Johnson"].map((name) => ({ name }))

describe("listNames", () => {
  it("lists first names without a comma before the last", () => {
    expect(listNames(people.slice(0, 1))).toBe("Ada")
    expect(listNames(people.slice(0, 2))).toBe("Ada and Grace")
    expect(listNames(people.slice(0, 3))).toBe("Ada, Grace and Alan")
  })

  it("counts everyone past the most it may name", () => {
    expect(listNames(people)).toBe("Ada, Grace and 2 more")
    expect(listNames(people, 4)).toBe("Ada, Grace, Alan and Katherine")
  })
})

describe("sayWhat", () => {
  it("agrees with how many people there are", () => {
    expect(sayWhat(people.slice(0, 1), "typing")).toBe("Ada is typing")
    expect(sayWhat(people.slice(0, 2), "typing")).toBe("Ada and Grace are typing")
  })
})

describe("sayWhatBriefly", () => {
  it("names one person, and counts more", () => {
    expect(sayWhatBriefly(people.slice(0, 1), "writing")).toBe("Ada is writing")
    expect(sayWhatBriefly(people.slice(0, 3), "writing")).toBe("3 people writing")
  })
})
