import { createStartHandler, defaultStreamHandler } from "@tanstack/react-start/server"
export default {
  fetch: createStartHandler(defaultStreamHandler),
  async application() {
    const { app } = await import("./hosted/app.server")
    if (process.argv[2] === "serve") {
      const { inviteSamples } = await import("./hosted/invites.server")
      await inviteSamples()
    }
    return app
  }
}
