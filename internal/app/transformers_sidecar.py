import json
import os
import sys
import warnings
import wave

warnings.filterwarnings("ignore")

# Native libraries log to fd 1. Keep stdout for the JSON result.
_stdout_fd = os.dup(1)
os.dup2(2, 1)


def emit(payload):
    sys.stdout.flush()
    os.dup2(_stdout_fd, 1)
    print(json.dumps(payload))
    sys.stdout.flush()

model_dir, wav_path, language = sys.argv[1], sys.argv[2], sys.argv[3]
engine = sys.argv[4] if len(sys.argv) > 4 else "transformers"

with wave.open(wav_path, "rb") as audio:
    channels = audio.getnchannels()
    rate = audio.getframerate()
    raw = audio.readframes(audio.getnframes())
    duration_seconds = audio.getnframes() / audio.getframerate()

if engine == "mlx":
    from mlx_audio.stt import load

    model = load(model_dir)
    result = model.generate(wav_path)
    text = getattr(result, "text", None)
    if text is None:
        text = str(result)
    text = str(text).strip()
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
    sys.exit(0)

import numpy as np

samples = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
if channels > 1:
    samples = samples.reshape(-1, channels).mean(axis=1)
if rate != 16000 and len(samples) > 0:
    target = max(1, int(len(samples) * 16000 / rate))
    samples = np.interp(
        np.linspace(0, len(samples) - 1, target),
        np.arange(len(samples)),
        samples,
    ).astype(np.float32)
duration = len(samples) / 16000.0

from transformers import pipeline
import torch

device = "mps" if torch.backends.mps.is_available() else -1
try:
    recognizer = pipeline(
        "automatic-speech-recognition",
        model=model_dir,
        device=device,
        trust_remote_code=True,
    )
except Exception:
    recognizer = pipeline(
        "automatic-speech-recognition",
        model=model_dir,
        device=-1,
        trust_remote_code=True,
    )
options = {
    "chunk_length_s": 30,
    "stride_length_s": 5,
    "return_timestamps": True,
}
if language and language != "auto":
    model_type = str(getattr(recognizer.model.config, "model_type", "")).lower()
    if "whisper" in model_type:
        options["generate_kwargs"] = {"language": language, "task": "transcribe"}

try:
    result = recognizer(samples, **options)
except (TypeError, ValueError):
    options.pop("return_timestamps", None)
    options.pop("generate_kwargs", None)
    result = recognizer(samples, **options)

segments = []
chunks = result.get("chunks") if isinstance(result, dict) else None
if chunks:
    for chunk in chunks:
        text = str(chunk.get("text", "")).strip()
        if not text:
            continue
        timestamp = chunk.get("timestamp") or (None, None)
        start = timestamp[0] if timestamp[0] is not None else 0
        end = (
            timestamp[1]
            if len(timestamp) > 1 and timestamp[1] is not None
            else duration
        )
        segments.append(
            {
                "startMs": int(start * 1000),
                "endMs": int(end * 1000),
                "text": text,
            }
        )
else:
    text = (
        str(result.get("text", "")).strip()
        if isinstance(result, dict)
        else str(result).strip()
    )
    if text:
        segments.append(
            {
                "startMs": 0,
                "endMs": int(duration * 1000),
                "text": text,
            }
        )

emit({"segments": segments})
