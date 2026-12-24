"""Where every scene and caption falls. frontend/src/timing.ts must agree;
both are tested against shared/timeline.json."""
import math
import re

from .models import Project, Scene, Word

FPS = 30
LEAD = 0.4
TAIL = 0.5
FADE_FRAMES = 15
MOTIONS = ("zoom_in", "pan_right", "zoom_out", "pan_left")
LINE_LENGTH = {
    ("clean", "16:9"): 44, ("clean", "9:16"): 24, ("clean", "1:1"): 30,
    ("box", "16:9"): 44, ("box", "9:16"): 24, ("box", "1:1"): 30,
    ("bold", "16:9"): 18, ("bold", "9:16"): 14, ("bold", "1:1"): 16,
}


def half_up(value: float) -> int:
    return math.floor(value + 0.5)


def scene_seconds(scene: Scene) -> float:
    if scene.voice:
        return max(LEAD + scene.voice.seconds + TAIL, scene.seconds or 0.0)
    return scene.seconds or max(3.0, len(scene.narration.split()) / 2.5 + LEAD + TAIL)


def motion(scene: Scene, index: int) -> str:
    return MOTIONS[index % len(MOTIONS)] if scene.motion == "auto" else scene.motion


def layout(project: Project) -> tuple[list[dict], int]:
    """Start and length of each scene in frames, with its overlap into the one before."""
    spans, end = [], 0
    for scene in project.scenes:
        frames = half_up(scene_seconds(scene) * FPS)
        overlap = 0
        if spans and project.transition == "fade":
            overlap = min(FADE_FRAMES, spans[-1]["frames"] // 2, frames // 2)
        start = end - overlap
        spans.append({"start": start, "frames": frames, "overlap": overlap})
        end = start + frames
    return spans, end


def spread(text: str, seconds: float) -> list[Word]:
    """Word times for speech that came without any, shared out by length."""
    words = text.split()
    total = sum(len(w) + 1 for w in words)
    out, at = [], 0.0
    for word in words:
        length = seconds * (len(word) + 1) / total
        out.append(Word(text=word, start=at, end=at + length))
        at += length
    return out


def caption_lines(project: Project) -> list[dict]:
    if project.captions == "none":
        return []
    limit = LINE_LENGTH[project.captions, project.aspect]
    spans, _ = layout(project)
    lines = []
    for scene, span in zip(project.scenes, spans):
        begin = span["start"] / FPS + LEAD
        if scene.voice:
            words = scene.voice.words or spread(scene.voice.text, scene.voice.seconds)
        else:
            words = spread(scene.narration, span["frames"] / FPS - LEAD - TAIL)
        groups: list[list[Word]] = []
        for word in words:
            if groups:
                last = groups[-1]
                length = len(" ".join(w.text for w in last))
                ended = re.search(r"[.!?]$", last[-1].text)
                paused = re.search(r"[,;:]$", last[-1].text) and length >= limit / 2
                if length + 1 + len(word.text) <= limit and not ended and not paused:
                    last.append(word)
                    continue
            groups.append([word])
        for index, group in enumerate(groups):
            end = group[-1].end + 0.3
            if index + 1 < len(groups) and groups[index + 1][0].start - group[-1].end < 0.4:
                end = groups[index + 1][0].start
            lines.append({
                "start": begin + group[0].start, "end": begin + end,
                "words": [
                    {"text": w.text, "start": begin + w.start, "end": begin + w.end} for w in group
                ],
            })
    return lines
