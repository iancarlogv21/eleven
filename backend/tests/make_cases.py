"""Rewrites shared/timeline.json. Run it only after changing the timing rules on purpose."""
import json
from pathlib import Path

from app.models import Project
from app.timeline import caption_lines, layout

FILE = Path(__file__).resolve().parents[2] / "shared" / "timeline.json"


def answer(project: Project) -> dict:
    spans, total = layout(project)
    return {"spans": spans, "total": total, "lines": caption_lines(project)}


def scene(key: str, text: str, seconds=None, voice=None) -> dict:
    out = {"id": key, "narration": text, "seconds": seconds}
    if voice:
        length, words = voice
        out["voice"] = {
            "id": key * 32, "source": "made" if words else "recorded", "text": text, "seconds": length, "words": words,
        }
    return out


def cases() -> list[dict]:
    text = "Workers pick each cherry by hand, and only when it is ripe. Nothing else will do."
    timed = [
        {"text": w, "start": i * 0.31 + (0.6 if i > 11 else 0), "end": i * 0.31 + 0.27 + (0.6 if i > 11 else 0)}
        for i, w in enumerate(text.split())
    ]
    scenes = [
        scene("a", text, voice=(5.913, timed)),
        scene("b", "Short.", seconds=1),
        scene("c", "A recording with no word times, spread out by length instead.", voice=(3.377, [])),
        scene("d", "", seconds=2.45),
        scene("e", "Held longer than the voice needs.", seconds=9.05, voice=(2.2, [])),
    ]
    looks = [
        ("16:9", "clean", "fade"), ("9:16", "clean", "cut"), ("16:9", "bold", "cut"),
        ("9:16", "bold", "fade"), ("9:16", "box", "fade"), ("16:9", "none", "fade"),
        ("1:1", "clean", "fade"), ("1:1", "bold", "cut"),
    ]
    out = []
    for aspect, captions, transition in looks:
        project = Project(aspect=aspect, captions=captions, transition=transition, scenes=scenes)
        out.append({"project": project.model_dump(), "expect": answer(project)})
    return out


if __name__ == "__main__":
    FILE.write_text(json.dumps(cases(), indent=1), "utf-8")
