"""Install Kokoro and its voices in one folder. Needs Python 3.10 to 3.13 and nothing else.

    python get_kokoro.py [--home FOLDER] [--voice NAME ...]

The folder is --home, else $KOKORO_HOME, else ~/.cache/kokoro. It gets a .venv with the kokoro-onnx package, the model,
and each voice asked for. Running it again only fetches what's missing. Every download is checked against voices.json.
"""

import argparse
import hashlib
import json
import os
import subprocess
import sys
import urllib.request
import venv
from pathlib import Path

PACKAGE = "kokoro-onnx>=0.6.1,<0.7"
SOURCE = json.loads((Path(__file__).parent / "voices.json").read_text("utf-8"))


def digest(path):
    found = hashlib.sha256()
    with path.open("rb") as file:
        while chunk := file.read(1 << 20):
            found.update(chunk)
    return found.hexdigest()


def fetch(remote, target, sha256):
    if target.exists() and digest(target) == sha256:
        print(f"have  {target}")
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    part = target.with_name(target.name + ".part")
    print(f"fetch {target}", flush=True)
    with urllib.request.urlopen(f"{SOURCE['source']}/resolve/{SOURCE['revision']}/{remote}", timeout=60) as answer:
        with part.open("wb") as file:
            while chunk := answer.read(1 << 20):
                file.write(chunk)
    if digest(part) != sha256:
        part.unlink()
        sys.exit(f"{remote} arrived damaged or changed, so it was deleted. Try again.")
    part.replace(target)


def main():
    options = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    options.add_argument("--home", type=Path)
    options.add_argument("--voice", nargs="+", default=["af_heart"], choices=sorted(SOURCE["voices"]), metavar="NAME")
    chosen = options.parse_args()
    if not (3, 10) <= sys.version_info[:2] <= (3, 13):
        sys.exit(f"Kokoro needs Python 3.10 to 3.13, and this is {sys.version.split()[0]}. See install-kokoro.md.")

    home = chosen.home or Path(os.environ.get("KOKORO_HOME") or Path.home() / ".cache" / "kokoro")
    home = home.expanduser().resolve()
    python = home / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    if not python.exists():
        print(f"make  {home / '.venv'}", flush=True)
        venv.create(home / ".venv", with_pip=True)
    if subprocess.run([python, "-c", "import kokoro_onnx"], capture_output=True).returncode != 0:
        subprocess.run([python, "-m", "pip", "install", "--quiet", "--disable-pip-version-check", PACKAGE], check=True)

    fetch(SOURCE["model"]["path"], home / "model" / "model.onnx", SOURCE["model"]["sha256"])
    for voice in chosen.voice:
        fetch(f"voices/{voice}.bin", home / "model" / "voices" / f"{voice}.bin", SOURCE["voices"][voice])
    print(f"Kokoro is ready in {home}")
    if home != (Path.home() / ".cache" / "kokoro").resolve() and os.environ.get("KOKORO_HOME") != str(home):
        print(f"Set KOKORO_HOME to {home}, so the other scripts find it.")


if __name__ == "__main__":
    main()
