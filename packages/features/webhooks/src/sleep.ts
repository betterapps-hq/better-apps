/** Waits for some time. */
export const sleep = async (ms: number): Promise<void> => new Promise((resolve) => void setTimeout(resolve, ms))
