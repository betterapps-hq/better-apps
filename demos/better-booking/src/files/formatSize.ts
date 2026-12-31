const sizes = new Intl.NumberFormat("en", { notation: "compact", style: "unit", unit: "byte", unitDisplay: "narrow" })

/** A file's size, such as "120KB" or "1.4MB". */
export const formatSize = (bytes: number) => sizes.format(bytes)
