import re
import uuid
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import config, library, publish, render, scenes, store, voice
from .captions import to_srt
from .models import Details, Job, Media, Music, Project, SavedProject, Voice


@asynccontextmanager
async def life(_: FastAPI):
    store.setup()
    yield


app = FastAPI(title="Eleven API", version="1.0.0", lifespan=life)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost", "testserver"])
renderer = render.Renderer()


@app.exception_handler(scenes.SceneError)
@app.exception_handler(library.MediaError)
@app.exception_handler(voice.VoiceError)
def explain(_: Request, error: Exception) -> JSONResponse:
    return JSONResponse({"detail": str(error)}, 400)


class Script(BaseModel):
    script: str = Field(min_length=1)


class Topic(BaseModel):
    topic: str = Field(min_length=3, max_length=300)
    seconds: int = Field(60, ge=15)


class Say(BaseModel):
    text: str = Field(min_length=1)
    speaker: str = "af_heart"
    speed: float = Field(1, ge=0.7, le=1.4)


class Found(BaseModel):
    id: str


class Keys(BaseModel):
    google: str | None = Field(None, max_length=200, pattern=r"^[\w.\-]*$")
    pexels: str | None = Field(None, max_length=200, pattern=r"^[\w.\-]*$")


@app.get("/api/status")
def status() -> dict:
    return {
        "gemini": bool(config.key("google")), "pexels": bool(config.key("pexels")),
        "voice": voice.ready(), "speakers": voice.SPEAKERS,
    }


@app.put("/api/keys")
def keys(body: Keys) -> dict:
    for name in ("google", "pexels"):
        value = getattr(body, name)
        if value is not None:
            config.save_key(name, value)
    return status()


def _found(project: SavedProject | None) -> SavedProject:
    if project is None:
        raise HTTPException(404, "That video is not here any more.")
    return project


@app.get("/api/projects")
def list_projects() -> list[dict]:
    return [
        {
            "id": p.id, "title": p.title, "aspect": p.aspect, "updated_at": p.updated_at,
            "scenes": len(p.scenes), "thumbs": [s.media.thumb for s in p.scenes if s.media][:4],
            "seconds": render.layout(p)[1] / render.FPS,
        }
        for p in store.every()
    ]


@app.post("/api/projects", status_code=201)
def new_project(body: Project) -> SavedProject:
    return store.create(body)


@app.get("/api/projects/{key}")
def get_project(key: str) -> SavedProject:
    return _found(store.get(key))


@app.put("/api/projects/{key}")
def save_project(key: str, body: Project) -> SavedProject:
    return _found(store.save(key, body))


@app.delete("/api/projects/{key}", status_code=204)
def delete_project(key: str) -> None:
    active = renderer.active()
    if active and active.project_id == key:
        raise HTTPException(409, "This video is being exported. Stop the export first.")
    for export in store.remove(key):
        (config.EXPORTS / f"{export}.mp4").unlink(missing_ok=True)


@app.post("/api/scenes")
def make_scenes(body: Script) -> dict:
    if not body.script.strip():
        raise scenes.SceneError("Paste a script first.")
    plan, by = scenes.plan(body.script.strip())
    return {**plan.model_dump(), "by": by}


@app.post("/api/script")
def write_script(body: Topic) -> dict:
    return {"script": scenes.draft(body.topic.strip(), body.seconds)}


@app.post("/api/details")
def make_details(body: Project) -> Details:
    return publish.write(body)


@app.get("/api/media")
def find_media(q: str, kind: str = "image", aspect: str = "16:9") -> list[dict]:
    q = " ".join(q.split())[:100]
    if len(q) < 2:
        raise library.MediaError("Type what the picture should show.")
    return library.search(q, "video" if kind == "video" else "image", aspect)


@app.post("/api/media")
def take_media(body: Found) -> Media:
    return library.take(body.id)


async def _receive(file: UploadFile, limit: int) -> Path:
    path = config.TEMP / uuid.uuid4().hex
    size = 0
    try:
        with path.open("wb") as out:
            while chunk := await file.read(1 << 20):
                size += len(chunk)
                if size > limit:
                    raise library.MediaError(f"That file is over {limit >> 20} MB.")
                out.write(chunk)
    except BaseException:
        path.unlink(missing_ok=True)
        raise
    return path


async def _use(file: UploadFile, limit: int, work):
    from starlette.concurrency import run_in_threadpool

    path = await _receive(file, limit)
    try:
        return await run_in_threadpool(work, path)
    finally:
        path.unlink(missing_ok=True)


@app.post("/api/media/upload")
async def upload_media(file: UploadFile = File()) -> Media:
    return await _use(file, library.MAX_VIDEO, lambda p: library.upload(p, file.content_type or ""))


@app.post("/api/music")
async def upload_music(file: UploadFile = File()) -> Music:
    key, seconds = await _use(file, 1 << 30, library.add_music)
    return Music(id=key, name=Path(file.filename or "Music").stem[:200], seconds=seconds)


@app.post("/api/voice")
def make_voice(body: Say) -> Voice:
    return voice.make(body.text, body.speaker, body.speed)


@app.post("/api/voice/recording")
async def record_voice(file: UploadFile = File(), text: str = Form("")) -> Voice:
    return await _use(file, 1 << 30, lambda p: voice.keep_recording(p, text))


@app.post("/api/projects/{key}/exports", status_code=202)
def start_export(key: str) -> Job:
    project = _found(store.get(key))
    if not project.scenes:
        raise HTTPException(400, "Add a scene first.")
    for number, scene in enumerate(project.scenes, 1):
        if scene.media and not (config.MEDIA / scene.media.file).is_file():
            raise HTTPException(400, f"The picture of scene {number} is missing. Pick it again.")
        if scene.voice and not (config.VOICE / f"{scene.voice.id}.wav").is_file():
            raise HTTPException(400, f"The voice of scene {number} is missing. Make it again.")
    if project.music and not (config.MEDIA / f"{project.music.id}.mp3").is_file():
        raise HTTPException(400, "The music file is missing. Add it again.")
    job = renderer.start(key, project)
    if job is None:
        raise HTTPException(409, "Another video is being exported. Wait for it to finish.")
    return job


@app.get("/api/projects/{key}/exports")
def list_exports(key: str) -> dict:
    active = renderer.active()
    return {"exports": store.exports(key), "active": active if active and active.project_id == key else None}


@app.get("/api/jobs/{key}")
def get_job(key: str) -> Job:
    if key not in renderer.jobs:
        raise HTTPException(404, "That export was interrupted. Start it again.")
    return renderer.jobs[key]


@app.delete("/api/jobs/{key}")
def stop_job(key: str) -> Job:
    renderer.cancel(key)
    return get_job(key)


@app.delete("/api/exports/{key}", status_code=204)
def delete_export(key: str) -> None:
    if store.remove_export(key):
        (config.EXPORTS / f"{key}.mp4").unlink(missing_ok=True)


def _name(title: str) -> str:
    return re.sub(r"[^\w\- ]", "", title).strip()[:80] or "video"


@app.get("/api/exports/{key}/download")
def download_export(key: str, title: str = "video") -> FileResponse:
    path = config.EXPORTS / f"{key}.mp4"
    if not re.fullmatch(r"[a-f0-9]{32}", key) or not path.is_file():
        raise HTTPException(404, "That export is not here any more.")
    return FileResponse(path, media_type="video/mp4", filename=f"{_name(title)}.mp4")


@app.get("/api/projects/{key}/captions.srt")
def captions(key: str) -> PlainTextResponse:
    project = _found(store.get(key))
    return PlainTextResponse(to_srt(project), headers={
        "Content-Disposition": f'attachment; filename="captions-{key[:8]}.srt"'
    })


app.mount("/files/media", StaticFiles(directory=config.MEDIA))
app.mount("/files/voice", StaticFiles(directory=config.VOICE))
app.mount("/files/exports", StaticFiles(directory=config.EXPORTS))
app.mount("/files/fonts", StaticFiles(directory=config.FONTS))
if config.WEB.is_dir():
    app.mount("/", StaticFiles(directory=config.WEB, html=True))
