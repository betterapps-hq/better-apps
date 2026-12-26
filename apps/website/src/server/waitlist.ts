/** Adds people to the Better Apps Cloud waitlist, a segment of contacts in Resend. */
interface ResendOptions {
  apiKey: string
  segmentId: string
}

interface SignupOptions extends ResendOptions {
  /** Says no when one visitor signs up too often, which is someone filling the list with other people's addresses. */
  isAllowed: () => Promise<boolean>
}

// Browsers accept anything shaped like this, so the server does too.
const emailShape = /^[^\s@]+@[^\s@]+$/
const longestEmail = 254

function post(path: string, apiKey: string, body?: object): Promise<Response> {
  return fetch(`https://api.resend.com${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    ...(body && { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(10_000)
  })
}

async function joinWaitlist(email: string, { apiKey, segmentId }: ResendOptions): Promise<void> {
  const created = await post("/contacts", apiKey, { email, segments: [{ id: segmentId }] })
  if (created.ok) {
    return
  }
  // The account has other lists, and Resend refuses a contact it already has. Adding that contact to the segment keeps
  // the choices they made there, such as unsubscribing.
  const added = await post(`/contacts/${encodeURIComponent(email)}/segments/${segmentId}`, apiKey)
  if (!added.ok) {
    throw new Error(`Resend answered ${created.status} to a new contact, then ${added.status} to adding it to the list`)
  }
}

const answer = (status: number, text: string) => new Response(text, { status })
const joined = () => answer(200, "Thanks. We’ll email you the day it opens.")

/** Answers the Cloud page's form. It never says whether an address was on the list already. */
export async function handleSignup(request: Request, { isAllowed, ...resend }: SignupOptions): Promise<Response> {
  const form = await request.formData().catch(() => new FormData())
  // People never see this field. Programs that fill in every field are told they joined, and don't.
  if (form.get("website")) {
    return joined()
  }
  const value = form.get("email")
  const email = typeof value === "string" ? value.trim().toLowerCase() : ""
  if (email.length > longestEmail || !emailShape.test(email)) {
    return answer(400, "Check the email address, then try again.")
  }
  if (!(await isAllowed())) {
    return answer(429, "That’s a lot of signups. Wait a minute, then try again.")
  }
  try {
    await joinWaitlist(email, resend)
  } catch (error) {
    console.error("A waitlist signup failed.", error)
    return answer(502, "That didn’t go through, so you’re not on the list yet. Try again in a few minutes.")
  }
  return joined()
}
