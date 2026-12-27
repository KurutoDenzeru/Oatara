import json
import os
import sys
import warnings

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

from faster_whisper import WhisperModel

try:
    model = WhisperModel(model_dir, device="cpu", compute_type="int8")
except Exception:
    model = WhisperModel(model_dir, device="cpu", compute_type="float32")

options = {"beam_size": 5, "vad_filter": False}
if language and language != "auto":
    options["language"] = language

segments_iter, _info = model.transcribe(wav_path, **options)
segments = []
for segment in segments_iter:
    text = (segment.text or "").strip()
    if not text:
        continue
    segments.append(
        {
            "startMs": int(segment.start * 1000),
            "endMs": int(segment.end * 1000),
            "text": text,
        }
    )

emit({"segments": segments})
