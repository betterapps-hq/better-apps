# Install ffmpeg

ffmpeg joins the pictures, captions and voice into one `.mp4`. The skill needs a build with an H.264 encoder, which
nearly all have. It's a download of roughly 30 to 250 MB, depending on the build.

Tell the person which command you'll run, and get their yes first. Commands with `sudo` need their password, so ask them
to run those themselves.

## Pick the first that fits

| System                | Command                                                                  |
| --------------------- | ------------------------------------------------------------------------ |
| Windows               | `winget install --id Gyan.FFmpeg -e`                                     |
| Windows with Scoop    | `scoop install ffmpeg`                                                   |
| macOS with Homebrew   | `brew install ffmpeg`                                                    |
| Debian, Ubuntu        | `sudo apt-get update && sudo apt-get install -y ffmpeg`                  |
| Arch                  | `sudo pacman -S ffmpeg`                                                  |
| Alpine                | `apk add ffmpeg`                                                         |
| Fedora                | `sudo dnf install ffmpeg-free` (encodes with OpenH264)                   |
| conda                 | `conda install -c conda-forge ffmpeg`                                    |
| No admin rights, npm  | `npm install --prefix <folder> ffmpeg-static`                            |

For the last one, the program is `<folder>/node_modules/ffmpeg-static/ffmpeg` (`ffmpeg.exe` on Windows). Point
`DEMO_FFMPEG` at it. For any other system, use a build linked from <https://ffmpeg.org/download.html>.

## Check it

Run `node scripts/check.mjs`. The `ffmpeg` line shows its path and encoder.

- **Still missing after an install:** the shell that's open has the old `PATH`. Open a new one, or set `DEMO_FFMPEG` to
  the program's full path.
- **"No H.264 encoder":** this build leaves it out. Install another build from the table, and point `DEMO_FFMPEG` at it.
