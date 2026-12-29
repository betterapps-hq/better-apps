// What Azure shows for a policy of a queue, such as
// `Endpoint=sb://acme-prod.servicebus.windows.net/;SharedAccessKeyName=app;SharedAccessKey=…;EntityPath=orders`.

/** A policy's connection string, in its parts. */
export type ConnectionString = {
  /** The namespace's name, such as `acme-prod` for `acme-prod.servicebus.windows.net`. */
  namespace: string
  /** The queue's name, which can have folders in it. It's missing when the policy is for the whole namespace. */
  queueName: string | undefined
  keyName: string
  key: string
}

const endpoint = /^sb:\/\/([a-z][a-z\d-]{4,48}[a-z\d])\.servicebus\.windows\.net\/?$/i
/** It's in the address that events go to, so no folder in it is empty, `.` or `..`. */
const queueName = /^(?=.{1,260}$)(?!.*\/\.{0,2}\/)\w(?:[\w./-]*\w)?$/

/** Reads a connection string, or gives null when it isn't one of a policy at Azure Service Bus. */
export function readConnectionString(text: string): ConnectionString | null {
  const parts = new Map(
    text
      .split(";")
      .filter((part) => part.trim() !== "")
      .map((part) => {
        // A key ends in `=`, so only the first one splits.
        const at = part.indexOf("=")
        return [part.slice(0, at).trim().toLowerCase(), part.slice(at + 1).trim()] as const
      })
  )
  const [, namespace] = endpoint.exec(parts.get("endpoint") ?? "") ?? []
  const [name, keyName, key] = [parts.get("entitypath"), parts.get("sharedaccesskeyname"), parts.get("sharedaccesskey")]
  if (!namespace || !keyName || !key || !/^[\w.-]{1,256}$/.test(keyName) || !/^[\w+/=-]{1,256}$/.test(key)) {
    return null
  }
  if (name && !queueName.test(name)) {
    return null
  }
  return { namespace: namespace.toLowerCase(), queueName: name || undefined, keyName, key }
}
