/** Spreadsheets run a cell that starts like this as a formula, which someone's answer must never be. */
const startsFormula = /^[=+\-@\t\r]/

function toCell(value: string): string {
  const safe = startsFormula.test(value) && Number.isNaN(Number(value)) ? `'${value}` : value
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}

/** One row of a spreadsheet file. */
export const toCsvRow = (values: readonly string[]): string => `${values.map(toCell).join(",")}\r\n`

/** Tells Excel that the letters in the file are Unicode, so "Café" stays "Café". */
export const csvStart = "\uFEFF"
