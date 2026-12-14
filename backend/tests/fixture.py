"""Build synthetic test data using the public importer, before any server imports."""
import atexit
import json
import os
from pathlib import Path
import sys
import tempfile

import av
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
if "config" in sys.modules:
    raise RuntimeError("Start the tests in a fresh Python process.")
sandbox = tempfile.TemporaryDirectory()
atexit.register(sandbox.cleanup)
directory = Path(sandbox.name)
data = directory/"state"
course = directory/"course"
os.environ.update(STUDY_ORIGIN="http://127.0.0.1:8008", STUDY_COURSE_DIR=str(course),
                  STUDY_DATA_DIR=str(data), SAIN_AUDIO_WARMUP="0", LLM_BASE_URL="http://127.0.0.1:0/v1",
                  LLM_API_KEY="", HF_HUB_OFFLINE="1", TTS_ENGINE="kokoro")
sys.path[:0] = [str(ROOT/"backend"),str(ROOT/"tools")]

from course import example
from course_import import build

(course/"assets").mkdir(parents=True)
with av.open(str(course/"assets/check.mp3"), "w", format="mp3") as media:
    encoder = media.add_stream("mp3", rate=24000)
    encoder.codec_context.layout = "mono"
    frame = av.AudioFrame.from_ndarray(np.zeros((1,24000),dtype=np.int16),format="s16",layout="mono")
    frame.sample_rate = 24000
    for packet in encoder.encode(frame)+encoder.encode(None):
        media.mux(packet)
manifest = example()
book = manifest["books"][0]
book["lessons"] = [dict(book["lessons"][0],title="Unit "+str(i+1)) for i in range(7)]
manifest["books"].append(dict(book, level="A2", lessons=book["lessons"][:1]))
(course/"manifest.json").write_text(json.dumps(manifest),encoding="utf8")
build(course)
