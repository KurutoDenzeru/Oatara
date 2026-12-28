import json
import os
import sys
import wave

# Native libraries log to fd 1. Keep stdout for the JSON result.
_stdout_fd = os.dup(1)
os.dup2(2, 1)


def emit(payload):
    sys.stdout.flush()
    os.dup2(_stdout_fd, 1)
    print(json.dumps(payload))
    sys.stdout.flush()


import numpy as np
import transcribe_cpp

model_dir, wav_path, language = sys.argv[1], sys.argv[2], sys.argv[3]
try:
    vocabulary = json.loads(os.environ.get("OATARA_VOCABULARY", "[]"))
except Exception:
    vocabulary = []


def pick_model(folder):
    files = sorted(
        name
        for name in os.listdir(folder)
        if name.lower().endswith(".gguf") and "mmproj" not in name.lower()
    )
    if not files:
        raise RuntimeError("No GGUF model file found in this repo")
    for token in ("q4_k_m", "q4_k", "q8_0", "bf16", "f16", "f32"):
        for name in files:
            if token in name.lower():
                return os.path.join(folder, name)
    return os.path.join(folder, files[0])


with wave.open(wav_path, "rb") as audio:
    channels = audio.getnchannels()
    rate = audio.getframerate()
    raw = audio.readframes(audio.getnframes())

samples = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
if channels > 1:
    samples = samples.reshape(-1, channels).mean(axis=1)
if rate != 16000 and len(samples) > 0:
    target = max(1, int(len(samples) * 16000 / rate))
    samples = np.interp(
        np.linspace(0, len(samples) - 1, target),
        np.arange(len(samples)),
        samples,
    ).astype(np.float32)
pcm = samples.astype("<f4").tobytes()

model_file = model_dir if os.path.isfile(model_dir) else pick_model(model_dir)
with transcribe_cpp.Model(model_file) as model:
    with model.session() as session:
        options = {}
        if language and language != "auto":
            options["language"] = language
        if vocabulary:
            options["vocabulary"] = vocabulary
        try:
            result = session.run(pcm, **options)
        except Exception:
            options.pop("language", None)
            options.pop("vocabulary", None)
            result = session.run(pcm, **options)

segments = [
    {"startMs": int(segment.t0_ms), "endMs": int(segment.t1_ms), "text": segment.text.strip()}
    for segment in result.segments
    if segment.text.strip()
]
if not segments and result.text.strip():
    segments.append(
        {
            "startMs": 0,
            "endMs": int(len(samples) * 1000 / 16000),
            "text": result.text.strip(),
        }
    )

emit({"segments": segments})
