/** No story lasts long enough for what the app delivers every minute. */
export const deliverEveryMinute = () => undefined

/** Lets work go on by itself, as the app's server does. */
export const keepWorking = (work: Promise<unknown>): void => void work
