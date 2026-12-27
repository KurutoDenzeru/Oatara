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

model_dir, wav_path, language, engine = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]

with wave.open(wav_path, "rb") as audio:
    channels = audio.getnchannels()
    rate = audio.getframerate()
    raw = audio.readframes(audio.getnframes())

import numpy as np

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
duration = len(samples) / 16000.0

if engine == "openvino":
    from optimum.intel.openvino import OVModelForSpeechSeq2Seq

    model_cls = OVModelForSpeechSeq2Seq
else:
    from optimum.onnxruntime import ORTModelForSpeechSeq2Seq

    model_cls = ORTModelForSpeechSeq2Seq

attempts = [{}]
if os.path.isdir(os.path.join(model_dir, "onnx")):
    attempts.append({"subfolder": "onnx"})
model = None
last_error = None
for kwargs in attempts:
    try:
        model = model_cls.from_pretrained(model_dir, **kwargs)
        break
    except Exception as exc:
        last_error = exc
if model is None:
    raise RuntimeError(str(last_error) if last_error else "Could not load model")

from transformers import AutoProcessor, pipeline

processor = AutoProcessor.from_pretrained(model_dir)
tokenizer = getattr(processor, "tokenizer", None)
feature_extractor = getattr(processor, "feature_extractor", None)
recognizer = pipeline(
    "automatic-speech-recognition",
    model=model,
    tokenizer=tokenizer,
    feature_extractor=feature_extractor,
)
options = {
    "chunk_length_s": 30,
    "stride_length_s": 5,
    "return_timestamps": True,
}
if language and language != "auto":
    model_type = str(getattr(getattr(model, "config", None), "model_type", "")).lower()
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
        end = timestamp[1] if len(timestamp) > 1 and timestamp[1] is not None else duration
        segments.append(
            {
                "startMs": int(start * 1000),
                "endMs": int(end * 1000),
                "text": text,
            }
        )
else:
    text = str(result.get("text", "")).strip() if isinstance(result, dict) else str(result).strip()
    if text:
        segments.append({"startMs": 0, "endMs": int(duration * 1000), "text": text})

emit({"segments": segments})
