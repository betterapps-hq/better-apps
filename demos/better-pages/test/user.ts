// Someone's mouse and keyboard. What they press goes to whatever has the focus, as in a browser.
import userEvent from "@testing-library/user-event"

export const user = userEvent.setup({ delay: null })

/** Presses the keys that write these letters. Two of them would start the name of a key, unless they're there twice. */
export async function typeLetters(letters: string): Promise<void> {
  if (letters) {
    await user.keyboard(letters.replaceAll(/[{[]/g, "$&$&"))
  }
}
