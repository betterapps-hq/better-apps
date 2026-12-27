# The demo file

A demo file is a JavaScript module whose default export describes the video. `assets/example/demo.mjs` is a complete one
to copy.

```js
export default {
  title: "Approving an invoice",
  url: "http://localhost:3000",
  setup: async (t) => {
    // Before the video starts: sign in, close a cookie notice.
  },
  beats: [
    { card: { title: "Approving an invoice", text: "From draft to sent" }, say: "…" },
    {
      say: "Grace asks which order it's for.",
      run: async (t) => {
        await t.click("button", "Ask for changes")
        await t.see("Waiting for Alan")
      }
    }
  ]
}
```

## A beat

`say` starts, and `run` happens while it's being said. The beat ends when both are done, plus a short pause, and the
last one stays about a second longer. That's what keeps the voice and the picture together, so there's no timing to work
out.

| Field     | What it does                                                                                     |
| --------- | ------------------------------------------------------------------------------------------------ |
| `say`     | The words to speak.                                                                              |
| `run(t)`  | What happens on screen.                                                                          |
| `card`    | `{ title, text }`. Covers the screen. Its `run` happens hidden behind it, and the card stays until that's done. |
| `image`   | A picture file to fill the screen, relative to the demo file.                                    |
| `caption` | Words to show in place of `say`. `""` shows none. Cards and pictures show none by default.       |
| `before(t)` | Steps to do first, cut out of the video. Use it for anything slow, such as signing in as someone else. |
| `seconds` | The least time it lasts. For a beat with no words.                                               |
| `hold`    | Seconds to stay after the words and actions.                                                     |
| `voice`   | Another voice for this line.                                                                     |

`say` and `caption` differ when something is read one way and written another. Say "invoice ten thirteen" and show
"INV-1013".

## The demo

| Field         | Default                                   | Notes                                                             |
| ------------- | ----------------------------------------- | ----------------------------------------------------------------- |
| `title`       | `"demo"`                                  | Names the file.                                                   |
| `url`         | none                                      | The app. Leave it out if every beat is a card or a picture.       |
| `voice`       | `"af_heart"`                              | `false` for captions and no sound.                                |
| `speed`       | `1`                                       | 0.9 is calmer. Past 1.15 it sounds rushed.                        |
| `hold`        | `0.5`                                     | Seconds between beats.                                            |
| `captions`    | `true`                                    | `false` gives the app the whole frame. An `.srt` is always made.  |
| `size`        | `{ width: 1280, height: 720, scale: 1.5 }` | The page's size, and how much sharper the video is: 1920x1080. See below. |
| `colorScheme` | `"light"`                                 | Or `"dark"`.                                                      |
| `theme`       | dark navy                                 | `background`, `text`, `quiet`, `font` of cards and captions. The background is `#rrggbb`. |
| `recording`   | none                                      | A video that already exists. See below.                           |

### Size

- **The app fills only part of the frame:** make the page smaller and the scale bigger, such as
  `{ width: 960, height: 540, scale: 2 }`. The video stays 1920x1080, and everything in it looks larger.
- **A phone:** something like `{ width: 400, height: 860, scale: 2 }`.
- Captions take about a ninth of the height, off the bottom of the page.
- A caption longer than about 80 letters gets smaller type, so it looks different from the rest. Split the beat.

## What `t` can do

A `selector` is CSS. With `text`, it picks the match with exactly that text, label or placeholder, or else the first one
containing it. Each action waits for its target to appear, stop moving and be usable, so it needs no waiting around it.

| Call                         | What it does                                                                         |
| ---------------------------- | ------------------------------------------------------------------------------------ |
| `t.click(selector, text?)`   | Moves the pointer there and clicks.                                                  |
| `t.point(selector, text?)`   | Moves the pointer there, to draw the eye. It stops just under a line of words, and in the middle of anything bigger. |
| `t.type(words)`              | Types into what has focus, so click the field first. `{ replace: true }` clears it. The pointer hides meanwhile. |
| `t.key(name)`                | `Enter`, `Tab`, `Escape`, `Space`, the arrows, `Home`, `End`, `Backspace`, `Delete`. |
| `t.select(selector, option)` | Picks from a plain `<select>`, whose own list can't be recorded.                     |
| `t.see(words)`               | Waits until the page says this. Not placeholders or typed text.                      |
| `t.gone(words)`              | Waits until it doesn't.                                                              |
| `t.heard(words)`             | Waits until the voice has reached the end of these words of this `say`.              |
| `t.open(path)`               | Goes to a page. It can flash white, so do it behind a card or in `before`.           |
| `t.wait(ms)`                 | Waits. Mostly to let people read something.                                          |
| `t.js(code)`                 | Runs JavaScript in the page and gives back what it returns.                          |

End every click that matters with `t.see(...)`. It stops the take when the app didn't do what the voice says it did.

`t.heard("closer look")` lands an action on a word. It's worked out from how far through the line the words are, so
expect it to be within about a third of a second.

## Desktop, phone and terminal apps

The recorder only plays web pages. For anything else, there are two ways:

- **Pictures:** a beat per screenshot, with `image`.
- **A recording that already exists:** record it any way the system offers, set `recording: "take.mp4"`, and give each
  beat an `at`, the second it starts at. Beats then have only `at`, `say` and `caption`. If a line is too long for its
  gap, the script says by how much. The recording's own sound is left out.

## What it can't do

- Reach inside an `<iframe>`, or follow a link into a new tab. Use `t.open` for the new page.
- Show the browser's own pop-ups: `alert`, file choosers, date pickers, the list of a `<select>`.
- Use the person's own sign-ins, or anything an earlier run left behind. The browser starts empty every time, so sign in
  with a test account in `setup`. An app that keeps its data in the browser is back to the start by itself.
