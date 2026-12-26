import type { Config } from "./config.js"
import { refuseInput } from "./errors.js"
import { asSaved, jsonBytes } from "./json.js"
import { limits } from "./limits.js"
import { findRun, type Context } from "./loadRun.js"
import type { AnchorInput, MoveSpotInput } from "./options.js"
import { runModel, type RunRow } from "./schema.js"
import { notFound } from "./updateRun.js"
import { viewForServer, type WorkflowRun } from "./viewRuns.js"

/** Where a run's pin goes, as it's stored. */
export type Pin = Pick<RunRow, "anchorKind" | "anchor" | "anchorVersion">

export const noPin: Pin = { anchorKind: null, anchor: null, anchorVersion: null }

/** Checks an anchor against its kind. `version` is what it was made on when it doesn't say. */
export async function checkAnchor(
  config: Config,
  { kind, value, version: madeOn }: AnchorInput,
  version: string | null
): Promise<Pin> {
  const found = config.anchors.get(kind) ?? refuseInput(`Workflows aren't set up for the "${kind}" anchor kind.`)
  const result = await found.schema["~standard"].validate(value)
  if (result.issues) {
    return refuseInput("The anchor isn't valid.", result.issues)
  }
  const saved = asSaved(result.value)
  if (saved === undefined) {
    return refuseInput("An anchor must be a value that JSON can hold.")
  }
  if (jsonBytes(saved) > limits.anchorBytes) {
    return refuseInput(`An anchor must be at most ${limits.anchorBytes / 1024} KB.`)
  }
  return { anchorKind: kind, anchor: saved, anchorVersion: madeOn === undefined ? version : madeOn }
}

/** Moves a run's pin, and changes nothing else about it. */
export async function moveSpot(config: Config, context: Context, input: MoveSpotInput): Promise<WorkflowRun> {
  const { runId, anchor, anchorVersion } = input
  const run = (await findRun(context.db, runId)) ?? notFound("run")
  if (anchor === undefined && anchorVersion === undefined) {
    refuseInput("Say where the pin goes: the `anchor`, the `anchorVersion` or both.")
  }
  if (anchor === undefined && run.anchorKind === null) {
    refuseInput("This run has no pin, so its `anchorVersion` needs an `anchor`.")
  }
  let pin: Pin = anchor === null ? noPin : { ...run, anchorVersion: anchorVersion ?? null }
  if (anchor) {
    pin = await checkAnchor(
      config,
      { ...anchor, version: anchorVersion === undefined ? anchor.version : anchorVersion },
      run.version
    )
  }
  const { anchorKind, anchor: value, anchorVersion: version } = pin
  await context.db.updateMany({
    model: runModel,
    where: [{ field: "id", value: runId }],
    update: { anchorKind, anchor: value, anchorVersion: version }
  })
  return viewForServer(config, context, runId)
}
