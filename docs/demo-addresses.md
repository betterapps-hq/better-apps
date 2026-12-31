# Demo addresses

On your machine the demos below and the website each have an HTTPS address of their own. They start through
[`@buildkitgg/dev-domains`](https://github.com/betterapps-hq/buildkit/tree/main/packages/tooling/dev-domains), which
picks a free port and puts a local proxy, [Portless](https://github.com/vercel-labs/portless), in front of it.
`dev-domains.config.ts` lists them and their names.

| App                                                   | Address                                     | In a worktree named `fix-login`                       |
| ----------------------------------------------------- | ------------------------------------------- | ----------------------------------------------------- |
| [Better Invoices](../demos/better-invoices/README.md) | `https://better-invoices.localhost`         | `https://better-invoices-fix-login.localhost`         |
| Better Invoices production build                      | `https://better-invoices-preview.localhost` | `https://better-invoices-preview-fix-login.localhost` |
| [Better Pages](../demos/better-pages/README.md)       | `https://pages.localhost`                   | `https://pages-fix-login.localhost`                   |
| [Better Booking](../demos/better-booking/README.md)   | `https://booking.localhost`                 | `https://booking-fix-login.localhost`                 |
| [Better Forms](../demos/better-forms/README.md)       | `https://forms.localhost`                   | `https://forms-fix-login.localhost`                   |
| [Website](../apps/website/README.md)                  | `https://better-apps.localhost`             | `https://better-apps-fix-login.localhost`             |

`dev` prints an app's address when it starts, and `pnpm exec dev-domains urls` lists them all. Copies in different
worktrees can run at the same time, each with its own sign-ins.

## The first start

The first start makes a certificate authority for your machine and asks you to trust it. On Windows it needs OpenSSL on
`PATH`. If a browser warns about the certificate, run `pnpm exec dev-domains doctor`.

## Names below a demo's address

Short links on `btap.app` and domains that customers own open below the demo's address, such as
`https://btap.app.booking.localhost` and `https://book.example.com.booking.localhost`. The proxy routes them in its
wildcard mode, which `dev-domains.config.ts` turns on.

Every project that uses Portless shares one proxy. If another project started it without that mode, these names answer
with a 404 page, and the demo prints how to restart the proxy when it starts:

```sh
pnpm exec portless proxy stop
pnpm exec dev-domains setup
```

## Requests from a server

Browsers send every name under `localhost` to your own machine. On Windows, Node doesn't, but `dev-domains` teaches it
to in the servers it starts, so one Node server can call another at its address. Cloudflare's runtime can't. An app that
Better Pages, Better Booking or Better Forms calls has to run at `http://127.0.0.1`, with a port of its own.
