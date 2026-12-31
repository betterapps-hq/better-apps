import { onVisit } from "../visit"

export let isDemo = false
onVisit((visit) => void (isDemo = visit.isDemo))
