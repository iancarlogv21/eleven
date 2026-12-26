"""Pictures, clips and music: searching, downloading and taking uploads."""
import json
import re
import subprocess
import uuid
from collections import OrderedDict
from pathlib import Path
from threading import Lock

import httpx
from PIL import Image, ImageOps

from . import config
from .models import Credit, Media

AGENT = {"User-Agent": "eleven/1.0 (local desktop tool)"}
MAX_IMAGE = 40 * 1024 * 1024
MAX_VIDEO = 2 * 1024 * 1024 * 1024
_found: OrderedDict[str, dict] = OrderedDict()
_searching = Lock()


class MediaError(Exception):
    pass


class UsedUp(MediaError):
    pass


def _remember(item: dict) -> dict:
    key = uuid.uuid4().hex
    _found[key] = item
    while len(_found) > 20000:
        _found.popitem(last=False)
    return {"id": key, "seconds": item.get("seconds", 0), **{k: item[k] for k in ("kind", "thumb", "alt", "credit")}}


def _get(client: httpx.Client, url: str, **kw) -> dict:
    try:
        reply = client.get(url, **kw)
        reply.raise_for_status()
        return reply.json()
    except httpx.HTTPStatusError as error:
        code = error.response.status_code
        pexels = "pexels.com" in str(error.request.url)
        if code == 429 and not pexels:
            raise UsedUp(
                "Today's free searches are used up. Add a free Pexels key under Keys, or upload a picture."
            ) from error
        if code == 429:
            raise UsedUp("The Pexels limit is used up for now. Try again in an hour.") from error
        if code in (401, 403) and pexels:
            raise MediaError("Pexels did not accept the key. Check it under Keys.") from error
        raise MediaError("The picture library returned an error. Try again.") from error
    except (httpx.RequestError, ValueError) as error:
        raise MediaError("Could not reach the picture library. Check the connection.") from error


def _pexels(client: httpx.Client, query: str, kind: str, aspect: str) -> list[dict]:
    auth = {"Authorization": config.key("pexels")}
    ask = {
        "query": query, "per_page": 24,
        "orientation": {"9:16": "portrait", "1:1": "square"}.get(aspect, "landscape"),
    }
    out = []
    if kind == "image":
        for p in _get(client, "https://api.pexels.com/v1/search", headers=auth, params=ask).get("photos", []):
            out.append({
                "kind": "image", "url": p["src"]["large2x"], "thumb": p["src"]["medium"],
                "alt": p.get("alt") or query,
                "credit": {"author": p["photographer"], "source": "Pexels", "url": p["url"], "license": "Pexels"},
            })
        return out
    for v in _get(client, "https://api.pexels.com/videos/search", headers=auth, params=ask).get("videos", []):
        files = [f for f in v["video_files"] if f.get("file_type") == "video/mp4" and f.get("width")]
        if files:
            best = min(files, key=lambda f: abs(max(f["width"], f["height"] or 0) - 1920))
            out.append({
                "kind": "video", "url": best["link"], "thumb": v["image"], "alt": query, "seconds": v.get("duration") or 0,
                "credit": {"author": v["user"]["name"], "source": "Pexels", "url": v["url"], "license": "Pexels"},
            })
    return out


def _openverse(client: httpx.Client, query: str, aspect: str) -> list[dict]:
    """No key needed, but only 10 searches a day."""
    data = _get(client, "https://api.openverse.org/v1/images/", params={
        "q": query, "license": "cc0,pdm,by", "page_size": 20, "size": "large",
        "aspect_ratio": {"9:16": "tall", "1:1": "square,wide"}.get(aspect, "wide"), "excluded_source": "wikimedia",
    })
    return [
        {
            "kind": "image", "url": r["url"], "thumb": r["thumbnail"], "alt": r.get("title") or query,
            "credit": {
                "author": (r.get("creator") or "Unknown")[:80], "source": r["source"].capitalize(),
                "url": r["foreign_landing_url"],
                "license": {"cc0": "CC0", "pdm": "Public domain"}.get(
                    r["license"], f"CC BY {r.get('license_version') or ''}".strip()),
            },
        }
        for r in data.get("results", []) if r.get("url", "").startswith("https://")
    ]


def _similar(answers: dict[str, list[dict]], group: str, query: str) -> list[dict]:
    """Earlier results that share a word with this search."""
    words = set(query.split())
    near = [
        (len(words & set(name.removeprefix(group).split())), items)
        for name, items in answers.items() if name.startswith(group)
    ]
    out = {i["url"]: i for score, items in sorted(near, key=lambda n: -n[0]) if score for i in items}
    return list(out.values())


def search(query: str, kind: str = "image", aspect: str = "16:9") -> list[dict]:
    """Answers are kept, so a long video does not use up the search limits."""
    query = query.lower()
    pexels = bool(config.key("pexels"))
    if kind == "video" and not pexels:
        raise MediaError("Video clips need a free Pexels key. Add one under Keys.")
    group = f"{'pexels' if pexels else 'open'} {kind} {aspect} | "
    with _searching:
        kept = config.DATA / "searches.json"
        try:
            answers = json.loads(kept.read_text("utf-8"))
        except (OSError, ValueError):
            answers = {}
        items = answers.get(group + query)
        if items is None:
            try:
                with httpx.Client(timeout=20, headers=AGENT) as client:
                    items = _pexels(client, query, kind, aspect) if pexels else _openverse(client, query, aspect)
                answers[group + query] = items
                kept.write_text(json.dumps(dict(list(answers.items())[-2000:])), "utf-8")
            except UsedUp:
                items = _similar(answers, group, query)
                if not items:
                    raise
    return [_remember(i) for i in items]


def _probe(path: Path) -> dict:
    run = subprocess.run(
        ["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", str(path)],
        capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=60,
    )
    return json.loads(run.stdout or "{}") if run.returncode == 0 else {}


def _ffmpeg(*args: str) -> None:
    run = subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *args],
        capture_output=True, timeout=3600,
    )
    if run.returncode:
        raise MediaError("That file could not be read.")


def _add_image(source: Path, credit: Credit | None) -> Media:
    key = uuid.uuid4().hex
    try:
        with Image.open(source) as opened:
            image = ImageOps.exif_transpose(opened).convert("RGB")
    except Exception as error:
        raise MediaError("That picture could not be read. Use a JPG, PNG or WebP.") from error
    if min(image.size) < 200:
        raise MediaError("That picture is too small for a video.")
    image.thumbnail((3840, 3840))
    image.save(config.MEDIA / f"{key}.jpg", quality=92)
    width, height = image.size
    image.thumbnail((640, 640))
    image.save(config.MEDIA / f"{key}-thumb.jpg", quality=82)
    return Media(id=key, kind="image", file=f"{key}.jpg", thumb=f"{key}-thumb.jpg",
                 width=width, height=height, credit=credit)


def _add_video(source: Path, credit: Credit | None) -> Media:
    key = uuid.uuid4().hex
    video = next((s for s in _probe(source).get("streams", []) if s["codec_type"] == "video"), None)
    if not video:
        raise MediaError("That file is not a video that can be read.")
    target = config.MEDIA / f"{key}.mp4"
    try:
        if video["codec_name"] == "h264" and video.get("pix_fmt") == "yuv420p":
            _ffmpeg("-i", str(source), "-map", "0:v:0", "-c", "copy", "-movflags", "+faststart", str(target))
        else:
            _ffmpeg("-i", str(source), "-map", "0:v:0", "-vf", "scale='min(1920,iw)':-2,format=yuv420p",
                    "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-movflags", "+faststart", str(target))
        _ffmpeg("-i", str(target), "-frames:v", "1", "-vf", "scale=640:-2", str(config.MEDIA / f"{key}-thumb.jpg"))
    except MediaError:
        target.unlink(missing_ok=True)
        raise
    with Image.open(config.MEDIA / f"{key}-thumb.jpg") as thumb:
        width, height = thumb.size
    scale = max(video["width"], video["height"]) / max(width, height)
    return Media(id=key, kind="video", file=f"{key}.mp4", thumb=f"{key}-thumb.jpg",
                 width=round(width * scale), height=round(height * scale), credit=credit)


def take(found_id: str) -> Media:
    """Download one search result. Only results this server found can be fetched."""
    item = _found.get(found_id)
    if not item:
        raise MediaError("That search has expired. Search again.")
    limit = MAX_IMAGE if item["kind"] == "image" else MAX_VIDEO
    temp = config.TEMP / uuid.uuid4().hex
    try:
        with httpx.stream("GET", item["url"], timeout=60, headers=AGENT, follow_redirects=True) as reply:
            reply.raise_for_status()
            size = 0
            with temp.open("wb") as file:
                for chunk in reply.iter_bytes():
                    size += len(chunk)
                    if size > limit:
                        raise MediaError("That file is too big.")
                    file.write(chunk)
        add = _add_image if item["kind"] == "image" else _add_video
        return add(temp, Credit(**item["credit"]))
    except httpx.HTTPError as error:
        raise MediaError("The download did not finish. Try again.") from error
    finally:
        temp.unlink(missing_ok=True)


def upload(path: Path, content_type: str) -> Media:
    if content_type.startswith("image/"):
        return _add_image(path, None)
    if content_type.startswith("video/"):
        return _add_video(path, None)
    raise MediaError("Use a picture or a video.")


def add_music(path: Path) -> tuple[str, float]:
    found = _probe(path)
    if not any(s["codec_type"] == "audio" for s in found.get("streams", [])):
        raise MediaError("That file has no sound in it.")
    key = uuid.uuid4().hex
    _ffmpeg("-i", str(path), "-map", "0:a:0", "-ac", "2", "-ar", "48000", "-b:a", "192k",
            str(config.MEDIA / f"{key}.mp3"))
    return key, float(_probe(config.MEDIA / f"{key}.mp3")["format"]["duration"])
