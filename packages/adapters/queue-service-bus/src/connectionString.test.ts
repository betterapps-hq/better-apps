import { describe, expect, it } from "vite-plus/test"
import { readConnectionString } from "./connectionString.js"

const text =
  "Endpoint=sb://acme-prod.servicebus.windows.net/;SharedAccessKeyName=app;SharedAccessKey=c2VjcmV0MQ==;EntityPath="
const read = { namespace: "acme-prod", keyName: "app", key: "c2VjcmV0MQ==" }

describe("a connection string", () => {
  it("has a queue, a policy and its key", () => {
    expect(readConnectionString(`${text}orders`)).toEqual({ ...read, queueName: "orders" })
    expect(readConnectionString(`  ${text}Orders/paid.2026_v-1 ;\n`)).toEqual({
      ...read,
      queueName: "Orders/paid.2026_v-1"
    })
  })

  it("can have its parts in any order, and any case", () => {
    const parts = `${text}orders`.replace("sb://acme-prod", "SB://Acme-Prod").replace("Endpoint", "endpoint").split(";")
    expect(readConnectionString(parts.reverse().join(";"))).toEqual({ ...read, queueName: "orders" })
  })

  it("has no queue when it's for the whole namespace", () => {
    expect(readConnectionString(text)).toEqual({ ...read, queueName: undefined })
    expect(readConnectionString(text.replace(";EntityPath=", ""))).toEqual({ ...read, queueName: undefined })
  })

  it.each([
    "",
    "orders",
    "c2VjcmV0MQ==",
    text.replace("SharedAccessKey=c2VjcmV0MQ==;", ""),
    text.replace("SharedAccessKeyName=app;", ""),
    text.replace("app", "app&x=1"),
    text.replace("c2VjcmV0MQ==", "c2Vj cmV0"),
    // None of these is a host at Azure Service Bus.
    ...[
      "sb://acme-prod.servicebus.windows.net.example.com/",
      "sb://example.com/acme-prod.servicebus.windows.net/",
      "sb://acme-prod.servicebus.windows.net@example.com/",
      "sb://acme-prod.servicebus.windows.net:8080/",
      "https://acme-prod.servicebus.windows.net/",
      "sb://a.b.servicebus.windows.net/",
      "sb://localhost;UseDevelopmentEmulator=true"
    ].map((endpoint) => text.replace("sb://acme-prod.servicebus.windows.net/", endpoint)),
    // None of these is a queue.
    ...[
      "../orders",
      "orders/../other",
      "orders/./other",
      "orders/..",
      "orders/",
      "/orders",
      "orders//paid",
      "orders?x=1",
      "orders#x"
    ].map((name) => text + name),
    text + "x".repeat(261)
  ])("isn't %j", (wrong) => {
    expect(readConnectionString(wrong)).toBeNull()
  })
})
