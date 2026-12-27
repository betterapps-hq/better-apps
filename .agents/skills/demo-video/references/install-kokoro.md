# Install Kokoro

Kokoro is a free voice that runs on the computer itself, with no account and no graphics card. The script text never
leaves the machine. It takes about 450 MB of disk, 326 MB of it one model file from
[Hugging Face](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX) (Apache 2.0).

Tell the person the size, the source and the folder, and get their yes first.

## 1. Choose the folder

It goes in `~/.cache/kokoro` unless `KOKORO_HOME` names another folder. Keep it outside any repository, so every project
shares it. If the person already has a Kokoro folder made by this skill, set `KOKORO_HOME` to it and skip to step 3.

## 2. Run the installer

`scripts/get_kokoro.py` needs Python 3.10 to 3.13. Newer Pythons don't work with Kokoro's package yet, so look at the
version before choosing a row.

| What's there                 | Command                                                             |
| ---------------------------- | ------------------------------------------------------------------- |
| [uv](https://docs.astral.sh/uv/) | `uv run --no-project --python 3.12 scripts/get_kokoro.py`       |
| Python 3.10 to 3.13          | `python3 scripts/get_kokoro.py`                                     |
| The Windows `py` launcher    | `py -3.12 scripts/get_kokoro.py`                                    |
| None of these                | Install uv, which fetches the right Python by itself, then use row 1 |

To install uv: `winget install --id astral-sh.uv -e`, `brew install uv`, or `pipx install uv`.

It makes the folder a Python environment of its own, so nothing is added to the system's Python. It installs the Heart
voice, `af_heart`. For others, add `--voice bf_emma am_michael`. Running it again only fetches what's missing.

If the folder isn't `~/.cache/kokoro`, the scripts need `KOKORO_HOME` each time they run. Offer to set it for good, and
leave that to the person, since it changes their system settings.

## 3. Check it

Run `node scripts/check.mjs`, then hear it say something:

```sh
node scripts/make.mjs assets/example/demo.mjs --voice --out <a temporary folder>
```

## If it fails

- **"No module named venv" or "ensurepip is not available":** Debian and Ubuntu keep it apart. Use uv, or ask the person
  to run `sudo apt-get install python3-venv`.
- **"CERTIFICATE_VERIFY_FAILED" on macOS:** Python from python.org needs its certificates once. Run
  `/Applications/Python 3.12/Install Certificates.command`, or use uv.
- **Behind a company proxy:** set `HTTPS_PROXY`. If Hugging Face is blocked, download the files that
  `scripts/voices.json` names on another network, and put them at `model/model.onnx` and `model/voices/<voice>.bin` in
  the folder. The installer checks them and carries on.
- **It can't be installed here at all:** set `voice: false` in the demo file. The video then has captions and no sound.

## Voices

`scripts/voices.json` lists them. The first letter is the accent or language and the second is `f` or `m`: `a` American,
`b` British, `e` Spanish, `f` French, `h` Hindi, `i` Italian, `p` Brazilian Portuguese. Write the script in the voice's
language.
