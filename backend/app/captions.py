import struct
from functools import cache

from . import config
from .models import Project
from .timeline import caption_lines

SIZES = {"16:9": (1920, 1080), "9:16": (1080, 1920), "1:1": (1080, 1080)}
FONTS = {
    "clean": ("Poppins SemiBold", "Poppins-SemiBold.ttf"),
    "box": ("Poppins SemiBold", "Poppins-SemiBold.ttf"),
    "bold": ("Anton", "Anton-Regular.ttf"),
}
# Text size and bottom margin as a share of the video height. Same numbers in Stage.tsx.
TEXT = {
    ("clean", "16:9"): 0.046, ("clean", "9:16"): 0.034, ("clean", "1:1"): 0.05,
    ("box", "16:9"): 0.042, ("box", "9:16"): 0.031, ("box", "1:1"): 0.046,
    ("bold", "16:9"): 0.09, ("bold", "9:16"): 0.07, ("bold", "1:1"): 0.11,
}
BOTTOM = {"16:9": 0.08, "9:16": 0.22, "1:1": 0.09}


@cache
def line_scale(file: str) -> float:
    """libass sizes text by the font's line height, browsers by the em."""
    data = (config.FONTS / file).read_bytes()
    tables = {}
    for i in range(struct.unpack(">H", data[4:6])[0]):
        tag, _, offset, _ = struct.unpack(">4sLLL", data[12 + i * 16 : 28 + i * 16])
        tables[tag] = offset
    em = struct.unpack(">H", data[tables[b"head"] + 18 : tables[b"head"] + 20])[0]
    up, down = struct.unpack(">HH", data[tables[b"OS/2"] + 74 : tables[b"OS/2"] + 78])
    return (up + down) / em


def _stamp(seconds: float, comma: bool = False) -> str:
    if comma:
        ms = max(0, round(seconds * 1000))
        return f"{ms // 3600000:02}:{ms // 60000 % 60:02}:{ms // 1000 % 60:02},{ms % 1000:03}"
    cs = max(0, round(seconds * 100))
    return f"{cs // 360000}:{cs // 6000 % 60:02}:{cs // 100 % 60:02}.{cs % 100:02}"


def _plain(text: str) -> str:
    return text.replace("\\", "/").replace("{", "(").replace("}", ")").replace("\n", " ")


def to_srt(project: Project) -> str:
    if project.captions in ("none", "bold"):
        project = project.model_copy(update={"captions": "clean"})
    return "\n".join(
        f"{i}\n{_stamp(line['start'], True)} --> {_stamp(line['end'], True)}\n"
        f"{' '.join(w['text'] for w in line['words'])}\n"
        for i, line in enumerate(caption_lines(project), 1)
    )


def to_ass(project: Project, lines: list[dict], begin: float = 0, end: float = float("inf")) -> str:
    """Captions between two moments, timed from the first."""
    width, height = SIZES[project.aspect]
    style = project.captions
    name, file = FONTS[style]
    size = TEXT[style, project.aspect] * height
    middle = project.caption_place == "middle"
    margin = 0 if middle else round(BOTTOM[project.aspect] * height)
    outline = {"clean": size * 0.06, "box": size * 0.14, "bold": size * 0.06}[style]
    border = 3 if style == "box" else 1
    back = "&H33000000" if style == "box" else "&H00000000"
    head = (
        "[Script Info]\nScriptType: v4.00+\nWrapStyle: 0\nScaledBorderAndShadow: yes\n"
        f"PlayResX: {width}\nPlayResY: {height}\n\n[V4+ Styles]\n"
        "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, "
        "BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, "
        "BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n"
        f"Style: Main,{name},{size * line_scale(file):.1f},&H00FFFFFF,&H00FFFFFF,{back},{back},"
        f"0,0,0,0,100,100,0,0,{border},{outline:.1f},0,{5 if middle else 2},"
        f"{round(width * 0.06)},{round(width * 0.06)},{margin},1\n\n[Events]\n"
        "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n"
    )
    events = []

    def add(start: float, stop: float, text: str) -> None:
        start, stop = max(start, begin) - begin, min(stop, end) - begin
        if stop > start:
            events.append(f"Dialogue: 0,{_stamp(start)},{_stamp(stop)},Main,,0,0,0,,{text}")

    for line in lines:
        if line["end"] <= begin or line["start"] >= end:
            continue
        words = [_plain(w["text"]) for w in line["words"]]
        if style != "bold":
            add(line["start"], line["end"], " ".join(words))
            continue
        words = [w.upper() for w in words]
        for i, word in enumerate(line["words"]):
            last = i + 1 == len(words)
            lit = [f"{{\\c&H4AD8FF&}}{w}{{\\c&HFFFFFF&}}" if i == j else w for j, w in enumerate(words)]
            add(word["start"], line["end"] if last else line["words"][i + 1]["start"], " ".join(lit))
    return head + "\n".join(events) + "\n"
