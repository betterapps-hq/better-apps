import { createCsrfMiddleware, createMiddleware, createStart } from "@tanstack/react-start"

/** Waits for the sample studio on the first request, so nobody sees half of it. */
const demoMiddleware = createMiddleware().server(async ({ next }) => {
  const { demoReady } = await import("./demo/demo.server")
  await demoReady()
  return next()
})

// Server functions only take same-origin requests. The Better Apps route needs no check, since it only accepts JSON,
// which browsers won't send across sites without a CORS preflight.
export const startInstance = createStart(() => ({
  requestMiddleware: [createCsrfMiddleware({ filter: ({ handlerType }) => handlerType === "serverFn" }), demoMiddleware]
}))
