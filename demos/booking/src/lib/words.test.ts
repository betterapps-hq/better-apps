import { describe, expect, it } from "vite-plus/test"
import { describeHosts } from "./hosts"
import { describeSeats } from "./seats"
import { count, initials, shownAddress } from "./words"

describe("names", () => {
  it("says who someone books", () => {
    const [ada, grace, gone] = [{ name: "Ada Lovelace" }, { name: "Grace Hopper" }, { name: null }]
    expect(describeHosts([ada], "maxAvailability")).toBe("Ada Lovelace")
    expect(describeHosts([ada, grace], "collective")).toBe("Ada and Grace")
    expect(describeHosts([ada, grace], "maxAvailability")).toBe("Ada or Grace")
    expect(describeHosts([gone], "collective")).toBe("someone who left")
  })

  it("makes initials of any name", () => {
    expect(["Ada Lovelace", "Mary Ann Evans", "Cher", " x "].map(initials)).toEqual(["AL", "ME", "CH", "X"])
  })
})

describe("seats", () => {
  const seats = { coming: 9, capacity: 12, seatsLeft: 3, waitlisted: 0 }

  it("says how full a class is", () => {
    expect(describeSeats(seats)).toBe("9 of 12 coming")
    expect(describeSeats({ ...seats, coming: 12, seatsLeft: 0 })).toBe("Full")
    expect(describeSeats({ ...seats, coming: 12, seatsLeft: 0, waitlisted: 3 })).toBe("Full, 3 waiting")
    expect(describeSeats({ ...seats, capacity: null })).toBe("9 coming")
  })

  it("counts a seat that’s held for someone as taken", () => {
    expect(describeSeats({ ...seats, coming: 11, seatsLeft: 0, waitlisted: 1 })).toBe("Full, 1 waiting")
  })
})

it("counts things", () => {
  expect([0, 1, 2].map((amount) => count(amount, "seat"))).toEqual(["0 seats", "1 seat", "2 seats"])
  expect(count(2, "person", "people")).toBe("2 people")
})

it("leaves out of an address what only your machine needs", () => {
  expect(shownAddress("http://book.example.com.booking.localhost:4391/s/guitar")).toBe("book.example.com/s/guitar")
  expect(shownAddress("https://book.example.com/")).toBe("book.example.com")
})
