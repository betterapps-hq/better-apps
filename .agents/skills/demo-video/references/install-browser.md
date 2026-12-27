# Install Node and a browser

Node runs the scripts. A browser built on Chromium plays the app and draws the captions and title cards. Most computers
already have one, because Chrome, Edge and Brave all count. Safari and Firefox don't.

The recorder starts the browser out of sight with an empty profile, so it never sees or changes the person's own
bookmarks, sign-ins or tabs.

Tell the person which command you'll run, and get their yes first.

## Node 22 or newer

Use whatever the project uses to manage Node (fnm, nvm, mise, Volta). Otherwise:

| System  | Command                                    |
| ------- | ------------------------------------------ |
| Windows | `winget install --id OpenJS.NodeJS.LTS -e` |
| macOS   | `brew install node`                        |
| Linux   | [nodejs.org/en/download](https://nodejs.org/en/download) |

## A browser

With Node there, this fetches a small one without touching the system's own. It's about 100 MB, and the scripts find it by
themselves:

```sh
npx --yes playwright install chromium-headless-shell
```

On a bare Linux server or container it also needs system libraries, which take `sudo`:
`npx --yes playwright install-deps chromium-headless-shell`.

To use a particular browser, set `DEMO_BROWSER` to its program.

## If it fails

- **"Didn't start in 30 seconds" with Chromium from Snap:** Snap keeps it out of the temporary folder. Use the command
  above.
- **Letters show as boxes on Linux:** there are no fonts. Install some, such as `fonts-noto-core`.
