import logging
import subprocess
import uuid
from pathlib import Path
from threading import Lock

import httpx
import soundfile

from . import config
from .models import Voice, Word
from .timeline import spread

log = logging.getLogger(__name__)
FILES = {
    "kokoro-timed.onnx": (
        "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX-timestamped/resolve/main/onnx/model.onnx",
        325_532_171,
    ),
    "voices-v1.0.bin": (
        "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin",
        28_214_398,
    ),
}
SPEAKERS = [
    {"id": "af_heart", "name": "Heart", "about": "American, warm"},
    {"id": "af_bella", "name": "Bella", "about": "American, bright"},
    {"id": "af_nicole", "name": "Nicole", "about": "American, close and quiet"},
    {"id": "am_michael", "name": "Michael", "about": "American, steady"},
    {"id": "am_fenrir", "name": "Fenrir", "about": "American, deep"},
    {"id": "am_puck", "name": "Puck", "about": "American, lively"},
    {"id": "bf_emma", "name": "Emma", "about": "British, clear"},
    {"id": "bm_george", "name": "George", "about": "British, calm"},
]
_lock = Lock()
_engine = None


class VoiceError(Exception):
    pass


def ready() -> bool:
    return all(
        (config.VOICE_MODELS / name).is_file() and (config.VOICE_MODELS / name).stat().st_size == size
        for name, (_, size) in FILES.items()
    )


def download(report=print) -> None:
    config.VOICE_MODELS.mkdir(parents=True, exist_ok=True)
    for name, (url, size) in FILES.items():
        target = config.VOICE_MODELS / name
        if target.is_file() and target.stat().st_size == size:
            continue
        part = target.with_suffix(".part")
        done = shown = 0
        with httpx.stream("GET", url, timeout=60, follow_redirects=True) as reply, part.open("wb") as file:
            reply.raise_for_status()
            for chunk in reply.iter_bytes(1 << 20):
                file.write(chunk)
                done += len(chunk)
                if done * 10 // size > shown:
                    shown = done * 10 // size
                    report(f"Voice files, {name}: {shown * 10}%")
        if part.stat().st_size != size:
            part.unlink()
            raise VoiceError(f"{name} did not download in full. Try again.")
        part.replace(target)


def _load():
    global _engine
    if _engine is None:
        if not ready():
            raise VoiceError("The voice files are not on this computer yet. Run setup again.")
        from kokoro_onnx import Kokoro

        _engine = Kokoro(
            str(config.VOICE_MODELS / "kokoro-timed.onnx"), str(config.VOICE_MODELS / "voices-v1.0.bin")
        )
        # This export names the output "durations"; the library looks for "duration".
        _engine.has_timings = True
    return _engine


def match_words(text: str, groups: list[tuple[float, float]], sizes: list[int]) -> list[Word] | None:
    """Give each written word its spoken groups: "1932" is said as several."""
    words = text.split()
    if len(words) != len(sizes) or sum(sizes) != len(groups):
        return None
    out, at = [], 0
    for word, size in zip(words, sizes):
        if size == 0:
            here = out[-1].end if out else 0.0
            out.append(Word(text=word, start=here, end=here))
            continue
        out.append(Word(text=word, start=groups[at][0], end=groups[at + size - 1][1]))
        at += size
    return out


def _words(engine, text: str, lang: str, marks, seconds: float) -> list[Word]:
    groups: list[list[float]] = []
    fresh = True
    for mark in marks:
        if mark.phoneme == " ":
            fresh = True
        elif mark.phoneme.isalpha() or mark.phoneme in "ˈˌː":
            if fresh:
                groups.append([mark.start, mark.end])
                fresh = False
            groups[-1][1] = mark.end
    sizes = [
        sum(any(c.isalpha() for c in g) for g in engine.tokenizer.phonemize(word, lang).split())
        for word in text.split()
    ]
    exact = match_words(text, [(a, min(b, seconds)) for a, b in groups], sizes)
    return exact or spread(text, seconds)


def make(text: str, speaker: str, speed: float) -> Voice:
    text = " ".join(text.split())
    if not any(c.isalnum() for c in text):
        raise VoiceError("Write something for the voice to say first.")
    if speaker not in {s["id"] for s in SPEAKERS}:
        raise VoiceError("Pick one of the listed voices.")
    lang = "en-gb" if speaker.startswith("b") else "en-us"
    with _lock:
        engine = _load()
        sound, rate, marks = engine.create_timed(text, voice=speaker, speed=speed, lang=lang)
        seconds = len(sound) / rate
        words = _words(engine, text, lang, marks, seconds)
    key = uuid.uuid4().hex
    soundfile.write(config.VOICE / f"{key}.wav", sound, rate, subtype="PCM_16")
    return Voice(id=key, source="made", text=text, speaker=speaker, speed=speed, seconds=seconds, words=words)


def keep_recording(path: Path, text: str) -> Voice:
    key = uuid.uuid4().hex
    target = config.VOICE / f"{key}.wav"
    quiet = "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.08"
    run = subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(path),
         "-af", f"highpass=f=70,{quiet},areverse,{quiet},areverse,loudnorm=I=-18:TP=-2",
         "-ac", "1", "-ar", "48000", str(target)],
        capture_output=True, timeout=3600,
    )
    seconds = soundfile.info(target).duration if run.returncode == 0 and target.exists() else 0
    if seconds < 0.3:
        target.unlink(missing_ok=True)
        raise VoiceError("There was no voice in that recording. Check the microphone and try again.")
    text = " ".join(text.split())
    return Voice(id=key, source="recorded", text=text, seconds=seconds, words=spread(text, seconds))
