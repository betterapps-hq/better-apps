import { createStartHandler, defaultStreamHandler } from "@tanstack/react-start/server"

export default {
  fetch: createStartHandler(defaultStreamHandler),
  async application() {
    return (await import("./better-apps.server")).app
  }
}
