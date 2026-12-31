import { currentVisit } from "../visit"
import { ofStudio } from "./ofStudio"

export const records = ofStudio((studio) => studio.records)

export const bookingSite = async (orgId: string) => `${currentVisit().studio.url.origin}/book/${orgId}`
