from typing import Literal

from pydantic import BaseModel, Field

Aspect = Literal["16:9", "9:16", "1:1"]
Motion = Literal["auto", "zoom_in", "zoom_out", "pan_left", "pan_right", "still"]
CaptionStyle = Literal["none", "clean", "box", "bold"]
Id = Field(pattern=r"^[a-f0-9]{32}$")


class Credit(BaseModel):
    author: str = ""
    source: str = ""
    url: str = ""
    license: str = ""


class Media(BaseModel):
    id: str = Id
    kind: Literal["image", "video"]
    file: str = Field(pattern=r"^[a-f0-9]{32}\.(jpg|mp4)$")
    thumb: str
    width: int
    height: int
    credit: Credit | None = None


class Word(BaseModel):
    text: str
    start: float = Field(ge=0)
    end: float = Field(ge=0)


class Voice(BaseModel):
    id: str = Id
    source: Literal["made", "recorded"]
    text: str
    speaker: str = ""
    speed: float = 1
    seconds: float = Field(gt=0, allow_inf_nan=False)
    words: list[Word] = []


class Scene(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    narration: str = ""
    keyword: str = Field("", max_length=200)
    visual_description: str = Field("", max_length=3000)
    image_prompt: str = Field("", max_length=4000)
    seconds: float | None = Field(None, ge=1, le=7200, allow_inf_nan=False)
    motion: Motion = "auto"
    focus_x: float = Field(0.5, ge=0, le=1)
    focus_y: float = Field(0.5, ge=0, le=1)
    media: Media | None = None
    voice: Voice | None = None


class Music(BaseModel):
    id: str = Id
    name: str = Field(max_length=200)
    seconds: float
    volume: float = Field(0.25, ge=0, le=1)


class Thumbnail(BaseModel):
    scene: str = ""
    text: str = Field("", max_length=200)
    style: Literal["bold", "clean", "band"] = "bold"
    place: Literal["left", "center", "bottom"] = "left"


class Chapter(BaseModel):
    scene: str
    title: str = Field(max_length=200)


class Details(BaseModel):
    """What goes with the video when it is posted."""

    title: str = Field("", max_length=200)
    description: str = ""
    tags: list[str] = []
    chapters: list[Chapter] = []


class Project(BaseModel):
    title: str = Field("Untitled video", max_length=200)
    script: str = ""
    aspect: Aspect = "16:9"
    transition: Literal["fade", "cut"] = "fade"
    look: Literal["image", "video"] = "image"
    captions: CaptionStyle = "clean"
    caption_place: Literal["bottom", "middle"] = "bottom"
    speaker: str = "af_heart"
    speed: float = Field(1, ge=0.7, le=1.4)
    music: Music | None = None
    scenes: list[Scene] = []
    thumbnail: Thumbnail | None = None
    details: Details | None = None


class SavedProject(Project):
    id: str
    created_at: float
    updated_at: float


class PlannedScene(BaseModel):
    """What the model or the local splitter returns for one scene."""

    narration: str
    keyword: str
    visual_description: str = ""
    image_prompt: str = ""


class ScenePlan(BaseModel):
    title: str
    scenes: list[PlannedScene]


class Job(BaseModel):
    id: str
    project_id: str
    status: Literal["rendering", "completed", "failed", "cancelled"] = "rendering"
    progress: int = 0
    message: str = "Getting ready"
    error: str | None = None
    export: dict | None = None
