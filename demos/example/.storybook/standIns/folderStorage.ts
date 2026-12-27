import { memoryStorage } from "@better-apps/attachments"

/** Keeps files in memory, where the app has a folder for them. */
export const folderStorage = () => memoryStorage()
