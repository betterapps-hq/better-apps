// What the test Worker takes from Cloudflare's runtime, with Cloudflare's own types and without their globals.
declare module "cloudflare:workers" {
  export const tracing: import("@cloudflare/workers-types").Tracing
}
