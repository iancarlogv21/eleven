import os
from pathlib import Path

from dotenv import load_dotenv, set_key

BACKEND = Path(__file__).resolve().parent.parent
ENV_FILE = BACKEND / ".env"
load_dotenv(ENV_FILE)

DATA = Path(os.getenv("VIDEO_DATA_DIR") or BACKEND / "data")
MEDIA = DATA / "media"
VOICE = DATA / "voice"
EXPORTS = DATA / "exports"
TEMP = DATA / "temp"
VOICE_MODELS = BACKEND / "voices"
FONTS = Path(__file__).resolve().parent / "fonts"
WEB = BACKEND.parent / "frontend" / "dist"

GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash")
KEYS = {"google": "GOOGLE_API_KEY", "pexels": "PEXELS_API_KEY"}

for folder in (MEDIA, VOICE, EXPORTS, TEMP):
    folder.mkdir(parents=True, exist_ok=True)


def key(name: str) -> str:
    return os.getenv(KEYS[name], "").strip()


def save_key(name: str, value: str) -> None:
    value = value.strip()
    ENV_FILE.touch()
    set_key(ENV_FILE, KEYS[name], value)
    os.environ[KEYS[name]] = value
