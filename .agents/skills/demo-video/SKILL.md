---
name: demo-video
description:
  "Plan, script, record and narrate a demo video of an app or feature, using ffmpeg and Kokoro, a free voice that runs
  locally. Use when someone wants a demo, product walkthrough, screencast or narrated how-to video, or wants a voiceover
  added to a recording or a set of screenshots."
---

# Demo video

A demo is a short story about one person getting one thing done. Work out the story first, because a clear recording of a
muddled story is still confusing.

**Keep going until you can hand over the finished video.** Every request ends with the video itself and how long it took
to make. Don't stop for approval of the brief, the outline or the script: the video is what the person can judge, and
changing a line afterwards only means running it again. Stop only to install or download something, or for an answer you
can't work out and can't record without.

Note the time before you do anything else, such as with `date`, so you can say how long it took.

You write one **demo file**: a list of **beats**, each a spoken line with what happens on screen while it's said. The
scripts here make the voice, play the beats in a real browser, and hold each one until its line is finished. So there's
no timing to work out, and changing a line means running it again.

Run the scripts from this skill's folder, or give their full paths. They need nothing from npm.

## 1. Work out the brief

Work these out from the conversation and the project, and make a sensible choice where they don't say:

- **Who's watching**, and what they already know.
- **The one thing** they should be able to say afterwards.
- **Where it will be seen**, which sets the length: 20 to 45 seconds on a homepage or in a post, 60 to 90 for a
  walkthrough. Past two minutes, split it.

Done when you can finish this sentence: "After watching, _someone_ will know that _something_."

## 2. Check the tools

```sh
node scripts/check.mjs
```

It names what's missing and which guide installs it: [ffmpeg](references/install-ffmpeg.md),
[Kokoro](references/install-kokoro.md), or [Node and a browser](references/install-browser.md). If `node` itself isn't
there, start with the last. Read only the guides it names, and get the person's yes before installing or downloading
anything. Planning doesn't need the tools, so carry on with it while something downloads.

Done when it says "Ready".

## 3. Walk through it yourself

Open the app and do the whole thing by hand, as the person in the story would. Write down the exact words on the buttons,
what changes after each step, and anything slow, ugly or broken. Guessing from the code gives you a script about an app
that isn't there.

With no browser tool of your own, let the recorder be your eyes: write a throwaway demo file whose beats have only `run`,
and `--rehearse` it (step 5) to get a picture after each step.

Use made-up sample data. The video may travel further than anyone plans, so real customers, prices, keys and email
addresses stay out of the frame. If the app saves to a server, use a copy of its data you can reset, because each take
uses it up.

Done when you've reached the ending once, and know how to get back to the start. If something is broken or confusing, say
so before recording it: a demo shows a rough edge, it doesn't hide it.

## 4. Outline it, then script it

Outline first, as a table: **what's on screen**, **what's said**, **why it's there**. Cut any row whose third column is
weak.

- Open with the problem or the result, within ten seconds. Nobody needs a tour of the menu.
- Follow one path. Leave out settings, side routes and "you can also".
- One idea to a beat. When a line has an "and then", it's two.
- Say who we are. When the story moves to another person, a card names them and what they want, or viewers lose track of
  whose screen it is.
- Show what the action led to, not only the click.
- End on the one thing from the brief.

Then write the lines for the ear:

- Say why it matters. The viewer can already see the click, so "Grace asks which order it's for" beats "Click the Ask for
  changes button".
- Short sentences, everyday words, one voice throughout. Read it out in your head, and rewrite what you'd stumble on.
- Heart, the default voice, says about three words a second, so 60 seconds holds about 150 words with pauses.
- Spell out what a voice trips over, such as codes, prices and symbols, and use `caption` for how it's written.
- Claim only what the video shows.

Put the script in a demo file, following [the demo file guide](references/demo-file.md). Keep it outside the project's
version control unless they want it there. Check the length with:

```sh
node scripts/make.mjs demo.mjs --script
```

Read it through once more as the person watching, then carry on to the rehearsal. Pause here to show the script only if
they asked to see it first.

## 5. Rehearse

```sh
node scripts/make.mjs demo.mjs --rehearse
```

It runs every beat fast, without recording, and saves a picture of each. A beat that fails says why and what the page
said, and saves how it looked. Reset the sample data between runs.

If the app runs on a dev server, open each page once first, because it builds them on demand and the first load can take
a minute. When it's still slow, run a production build instead, which also records more smoothly on a busy computer.
Production builds often limit sign-ins, so leave time between people.

Done when every beat passes and you've looked at every picture: right person, right screen, nothing private, and what the
line talks about is in view.

## 6. Make the video

Reset the sample data, then:

```sh
node scripts/make.mjs demo.mjs
```

It takes the length of the video plus a minute or so, so run it in the background if your commands have a time limit. It
only makes lines that changed. Everything lands in `demo-output` beside the demo file, or in `--out <folder>`: the
`.mp4`, an `.srt` of the captions, the voiceover alone, and `check.jpg`.

**Never commit the video**, or the voiceover and pictures made with it. They're large, and git keeps every version. A new
output folder ignores itself. If you use one that already exists inside a repository, check that git ignores what lands in
it.

Use Heart, `af_heart`, unless they ask for another voice. To let someone choose, or to hear the lines before recording,
`--voice` makes only the voiceover.

## 7. Check it, then hand it over

- Look at `check.jpg`, which has a picture from the end of each beat. Look for a wrong screen, a cut-off caption, a blank
  page, a mostly empty frame, or a beat that ends before its result appears.
- Read the beat times it printed. It marks beats that go quiet for long after their line. Split them, give them more to
  say, or move the slow part behind a card.
- Check that the sound is around -16 to -22 dB on average and peaks below 0. Long silences bring the average down.
- You can't hear it. Ask the person to listen for odd pronunciations, and fix those by respelling the word in `say` and
  keeping the right spelling in `caption`.

Put the sample data back, and stop any server you started for the app.

Then get the video in front of them. A tool that says it sent a file doesn't tell you that they can see it, so don't rely
on that alone:

- Copy it to a folder they know, such as Videos or Movies, without replacing a file that's already there.
- If you can also show it, as an attachment or on a page beside the conversation, do. Check that it plays there.

Finish with a message that has:

- **The video itself**: its full path, and where it's showing if it is. This comes first, even if you've sent it already.
- **How long it took to make**, from their request to now, and how much of that was the recording, which `Took` gives.
  Leave out time spent waiting for them.
- One line on what it shows, and any choice you made for them, such as who it's for.
- What you haven't checked, including how it sounds, and that any line can be changed.
