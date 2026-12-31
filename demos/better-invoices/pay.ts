// A payment at Stripe, to try a connected account on your own computer. Start it with the address and the secret that
// the connection's page has, and what's paid: node pay.ts <address> whsec_… INV-1009 770.15
import { request as overHttp } from "node:http"
import { request as overHttps } from "node:https"
import { text } from "node:stream/consumers"
import { payment } from "./test/stripe.ts"

const [address, secret, invoice, amount] = process.argv.slice(2)
const say = (line: string) => void process.stdout.write(`${line}\n`)

if (!address || !secret || !invoice || !amount) {
  say("Use it like this: node pay.ts <address> whsec_… INV-1009 770.15")
} else {
  const { protocol, host, hostname, port, pathname } = new URL(address)
  const paid = { invoice, amount: Math.round(Number(amount) * 100), id: `evt_${crypto.randomUUID()}` }
  const { method, headers, body } = await payment(paid, secret)
  const request = protocol === "https:" ? overHttps : overHttp
  // Only browsers find every name that ends in `.localhost`, so this goes to `localhost` with the name in it. Nothing
  // leaves this computer, so the certificate doesn't matter.
  request(
    {
      host: "localhost",
      port,
      path: pathname,
      method,
      headers: { ...headers, host },
      servername: hostname,
      rejectUnauthorized: false
    },
    async (response) => say(`Answered ${response.statusCode} ${await text(response)}`)
  )
    .on("error", (error) => say(String(error)))
    .end(body)
}
