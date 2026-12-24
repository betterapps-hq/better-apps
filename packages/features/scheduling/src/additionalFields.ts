// What an app's own form asked whoever books.
import { checkData, keptData, type Config } from "./config.js"
import { refuseInput } from "./errors.js"

/** Checks the answers, before the app's hook gets them. */
export async function checkAdditionalFields<Input extends { additionalFields?: unknown }>(
  { options }: Config,
  input: Input
): Promise<Input> {
  const fields = await checkData(options.additionalFields, input.additionalFields, "additionalFields")
  return { ...input, additionalFields: fields ?? undefined }
}

/** The same as they're saved, after the hook. */
export function keptAdditionalFields(config: Config, value: unknown): Record<string, unknown> | null {
  const fields = keptData(config.options.additionalFields, value, "additionalFields")
  const most = config.limits.additionalFieldsSize
  if (fields && new TextEncoder().encode(JSON.stringify(fields)).length > most) {
    refuseInput(`The \`additionalFields\` can be ${most} bytes at most.`, ["additionalFields"])
  }
  return fields
}
