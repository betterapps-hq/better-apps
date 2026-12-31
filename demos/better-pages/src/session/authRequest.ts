/** Posts to Better Auth. Gives back `null` when it worked, or the reason it didn't. */
export async function authRequest(path: string, body: object = {}): Promise<string | null> {
  const response = await fetch(`/api/auth/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  }).catch(() => null)
  if (!response) {
    return "That didn’t go through. Check your connection and try again."
  }
  if (response.ok) {
    return null
  }
  const { message } = (await response.json().catch(() => ({}))) as { message?: string }
  return message ?? "That didn’t work. Try again."
}
