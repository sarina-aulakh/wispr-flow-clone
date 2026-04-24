#!/usr/bin/env python3
"""
Long-running Whisper transcription server.
Reads .wav file paths from stdin, writes transcriptions to stdout.
Keeps the model in memory so it loads only once.
"""
import sys
import os

# Suppress noisy ctranslate2 / huggingface logs
os.environ.setdefault("CT2_VERBOSE", "-1")
os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "3")

from faster_whisper import WhisperModel


def main():
    model = WhisperModel("base", device="cpu", compute_type="int8")
    sys.stdout.write("READY\n")
    sys.stdout.flush()

    for line in sys.stdin:
        wav_path = line.strip()
        if not wav_path:
            continue
        try:
            segments, _ = model.transcribe(wav_path, beam_size=5)
            text = " ".join(seg.text.strip() for seg in segments).strip()
            sys.stdout.write(text + "\n")
        except Exception as exc:
            sys.stdout.write(f"ERROR: {exc}\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
