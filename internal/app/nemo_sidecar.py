import glob
import json
import os
import sys
import warnings
import wave

warnings.filterwarnings("ignore")

# Native libraries and NeMo log to fd 1. Keep stdout for the JSON result.
_stdout_fd = os.dup(1)
os.dup2(2, 1)


def emit(payload):
    sys.stdout.flush()
    os.dup2(_stdout_fd, 1)
    print(json.dumps(payload))
    sys.stdout.flush()


def emit_line(payload):
    os.write(_stdout_fd, (json.dumps(payload) + "\n").encode())


model_dir = sys.argv[1]
live = len(sys.argv) > 2 and sys.argv[2] == "--live"
if live:
    language = sys.argv[3] if len(sys.argv) > 3 else "auto"
else:
    wav_path, language = sys.argv[2], sys.argv[3]

files = sorted(glob.glob(os.path.join(model_dir, "*.nemo")))
ckpts = sorted(glob.glob(os.path.join(model_dir, "*.ckpt")))
if not files and not ckpts:
    raise RuntimeError("No .nemo or .ckpt model file found in this repo")

if not live:
    with wave.open(wav_path, "rb") as audio:
        duration_seconds = audio.getnframes() / audio.getframerate()

import nemo.collections.asr as nemo_asr


def restore(path):
    try:
        return nemo_asr.models.ASRModel.restore_from(path, map_location="cpu")
    except TypeError:
        return nemo_asr.models.ASRModel.restore_from(path)


def text_of(result):
    texts = []
    for item in result:
        text = getattr(item, "text", None)
        if text is None:
            text = str(item)
        text = str(text).strip()
        if text:
            texts.append(text)
    return " ".join(texts)


model = None
last_error = None
if files:
    model = restore(files[0])
else:
    for path in ckpts:
        for loader in (
            lambda p: restore(p),
            lambda p: nemo_asr.models.ASRModel.load_from_checkpoint(p, map_location="cpu"),
            lambda p: nemo_asr.models.ASRModel.load_from_checkpoint(p),
        ):
            try:
                model = loader(path)
                break
            except Exception as exc:
                last_error = exc
        if model is not None:
            break
    if model is None:
        raise RuntimeError(f"Could not load NeMo checkpoint: {last_error}")
model.eval()

if live:
    import numpy as np

    emit_line({"ready": True})
    stdin = sys.stdin.buffer
    while True:
        header = stdin.read(4)
        if len(header) < 4:
            break
        size = int.from_bytes(header, "little")
        if size <= 0:
            break
        raw = stdin.read(size)
        if len(raw) < size:
            break
        samples = np.frombuffer(raw, dtype="<f4").copy()
        try:
            result = model.transcribe(
                samples, batch_size=1, return_hypotheses=True, verbose=False
            )
        except TypeError:
            result = model.transcribe(samples, batch_size=1, verbose=False)
        emit_line({"text": text_of(result)})
    sys.exit(0)

try:
    result = model.transcribe(
        [wav_path], batch_size=1, return_hypotheses=True, verbose=False
    )
except TypeError:
    result = model.transcribe([wav_path], batch_size=1, verbose=False)

text = text_of(result)
segments = []
if text:
    segments.append(
        {
            "startMs": 0,
            "endMs": int(duration_seconds * 1000),
            "text": text,
        }
    )

emit({"segments": segments})
