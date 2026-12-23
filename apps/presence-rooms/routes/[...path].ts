import { roomsHandler } from "@better-apps/presence-cloudflare/room"
import { defineHandler } from "void"
import env from "../env"

const rooms = roomsHandler({ secret: () => env.PRESENCE_SECRET })

export const GET = defineHandler((context) => rooms(context.req.raw))
export const POST = defineHandler((context) => rooms(context.req.raw))
