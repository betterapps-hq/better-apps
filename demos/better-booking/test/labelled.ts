/** Finds a field by its label, without the mark that a required one has after it. */
export const labelled = (label: string) => (text: string) => text.replace(/ \*$/, "") === label
