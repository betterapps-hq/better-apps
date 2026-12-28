import type { FieldValue, Where } from "better-apps"

type Value = FieldValue

export const is = (field: string, value: Value): Where => ({ field, value })
export const isNot = (field: string, value: Value): Where => ({ field, operator: "ne", value })
export const isIn = (field: string, value: readonly Value[]): Where => ({ field, operator: "in", value })
export const isNotIn = (field: string, value: readonly Value[]): Where => ({ field, operator: "not_in", value })
export const isUntil = (field: string, value: Date): Where => ({ field, operator: "lte", value })
export const isAfter = (field: string, value: Date | number | string): Where => ({ field, operator: "gt", value })
export const isFrom = (field: string, value: Date): Where => ({ field, operator: "gte", value })
export const isBefore = (field: string, value: Date): Where => ({ field, operator: "lt", value })
export const contains = (field: string, value: string): Where => ({ field, operator: "contains", value })
/** Rows that have a time at all. */
export const hasTime = (field: string): Where => isAfter(field, new Date(0))
/** Rows without a time, or with one after another. */
export const isEmptyOrAfter = (field: string, value: Date): Where => ({
  anyOf: [[is(field, null)], [isAfter(field, value)]]
})
