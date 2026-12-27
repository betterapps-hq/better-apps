"""Read lines aloud with Kokoro. make.mjs runs this with the Python in Kokoro's own folder.

    python speak.py <jobs.json>

The file holds {"home": Kokoro's folder, "lines": [{"text", "voice", "speed", "file"}]}. Each line becomes one 24 kHz
mono .wav at its "file".
"""

import json
import sys
import wave
from pathlib import Path

import numpy as np
from kokoro_onnx import Kokoro

# What the first letter of a voice's name says about the language it speaks.
LANGUAGES = {"a": "en-us", "b": "en-gb", "e": "es", "f": "fr-fr", "h": "hi", "i": "it", "p": "pt-br"}


def main():
    jobs = json.loads(Path(sys.argv[1]).read_text("utf-8"))
    model = Path(jobs["home"]) / "model"
    voices = {}
    for line in jobs["lines"]:
        name = line["voice"]
        if name not in voices:
            packed = model / "voices" / f"{name}.npz"
            if not packed.exists():
                style = np.fromfile(model / "voices" / f"{name}.bin", dtype=np.float32).reshape(-1, 1, 256)
                np.savez(packed, **{name: style})
            voices[name] = Kokoro(str(model / "model.onnx"), str(packed))
        samples, rate = voices[name].create(line["text"], voice=name, speed=line["speed"], lang=LANGUAGES[name[0]])
        with wave.open(line["file"], "wb") as file:
            file.setnchannels(1)
            file.setsampwidth(2)
            file.setframerate(rate)
            file.writeframes((np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes())


if __name__ == "__main__":
    main()
