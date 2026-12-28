/** The app's own records, as links and files name them. */
export const formType = "form"
/** One person's answer to a form. */
export const responseType = "response"
/** An organization's logo. Its record is the organization itself. */
export const brandType = "brand"

const megabyte = 1024 * 1024

/** The largest file someone can add to an answer, and how many. */
export const answerFiles = { maxSize: 10 * megabyte, maxFiles: 10 }

/** The largest photo for a form's cover or a logo, and how many can be there while someone tries one after another. */
export const pictureFiles = { maxSize: 25 * megabyte, maxFiles: 20 }

export const logoTypes = ["image/svg+xml", "image/png", "image/jpeg", "image/webp"]
