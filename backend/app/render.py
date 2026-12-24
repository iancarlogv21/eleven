import itertools
import logging
import os
import shutil
import subprocess
import time
import uuid
from concurrent.futures import ThreadPoolExecutor, as_completed
from contextlib import suppress
from pathlib import Path
from threading import Event, Lock

import cv2
import numpy as np
import soundfile

from . import config, store
from .captions import SIZES, to_ass
from .models import Job, Project, Scene
from .timeline import FPS, LEAD, caption_lines, layout, motion

log = logging.getLogger(__name__)
# Lower priority, so the computer stays usable during a long export.
QUIET = getattr(subprocess, "CREATE_NO_WINDOW", 0) | getattr(subprocess, "BELOW_NORMAL_PRIORITY_CLASS", 0)
cv2.setNumThreads(2)


class Cancelled(Exception):
    pass


def run(command: list[str], cwd: Path, cancel: Event, frames=None) -> None:
    """Run FFmpeg, feeding it frames if there are any, until it ends or is stopped."""
    with (cwd / f"{uuid.uuid4().hex}.log").open("w+b") as errors:
        process = subprocess.Popen(
            ["ffmpeg", "-hide_banner", "-loglevel", "error", *([] if frames else ["-nostdin"]), "-y", *command],
            cwd=cwd, stdin=subprocess.PIPE if frames else subprocess.DEVNULL, stderr=errors, creationflags=QUIET,
        )
        try:
            if frames:
                try:
                    for frame in frames:
                        if cancel.is_set():
                            raise Cancelled
                        process.stdin.write(frame)
                    process.stdin.close()
                except OSError:
                    pass  # FFmpeg gave up early. Its exit code says why.
            while process.poll() is None:
                if cancel.wait(0.05):
                    raise Cancelled
        finally:
            if process.poll() is None:
                process.kill()
                process.wait()
            if frames:
                frames.close()
                with suppress(OSError):
                    process.stdin.close()
        if process.returncode:
            errors.seek(0)
            log.error("FFmpeg: %s", errors.read().decode("utf-8", "replace")[-2000:])
            raise RuntimeError("FFmpeg could not finish the video. The backend window has the details.")


def camera(move: str, frame: int, frames: int, fx: float, fy: float) -> tuple[float, float, float]:
    """Zoom, and where the smaller window sits in the picture. Stage.tsx moves the same way."""
    p = frame / max(1, frames - 1)
    eased = p * p * (3 - 2 * p)
    if move == "zoom_in":
        return 1 + 0.12 * eased, fx, fy
    if move == "zoom_out":
        return 1.12 - 0.12 * eased, fx, fy
    if move == "pan_left":
        return 1.12, 1 - eased, fy
    if move == "pan_right":
        return 1.12, eased, fy
    return 1, fx, fy


def still(scene: Scene, index: int, frames: int, first: int, count: int, size: tuple[int, int]):
    width, height = size
    # imdecode, since imread cannot open paths with letters like ñ on Windows.
    image = cv2.imdecode(np.fromfile(config.MEDIA / scene.media.file, np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        raise RuntimeError(f"The picture of scene {index + 1} could not be read. Pick it again.")
    # A little larger than the video, so zooming in stays sharp.
    scale = max(width / image.shape[1], height / image.shape[0]) * 1.12
    image = cv2.resize(
        image, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_CUBIC)
    full = image.shape[1], image.shape[0]
    crop_w, crop_h = min(full[0], width * 1.12), min(full[1], height * 1.12)
    left, top = (full[0] - crop_w) * scene.focus_x, (full[1] - crop_h) * scene.focus_y
    move = motion(scene, index)
    last = shown = None
    for frame in range(first, first + count):
        zoom, x, y = camera(move, frame, frames, scene.focus_x, scene.focus_y)
        if (zoom, x, y) != last:
            last = zoom, x, y
            window_w, window_h = crop_w / zoom, crop_h / zoom
            sx, sy = window_w / width, window_h / height
            at = np.float32([
                [sx, 0, left + (crop_w - window_w) * x + sx / 2 - 0.5],
                [0, sy, top + (crop_h - window_h) * y + sy / 2 - 0.5],
            ])
            shown = cv2.warpAffine(image, at, size, flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP,
                                   borderMode=cv2.BORDER_REPLICATE)
        yield shown


def clip(scene: Scene, first: int, count: int, size: tuple[int, int], work: Path):
    width, height = size
    look = (
        f"fps={FPS},trim=start_frame={first},setpts=PTS-STARTPTS,scale={width}:{height}:"
        f"force_original_aspect_ratio=increase:force_divisible_by=2,"
        f"crop={width}:{height}:(iw-ow)*{scene.focus_x:.4f}:(ih-oh)*{scene.focus_y:.4f},setsar=1"
    )
    process = subprocess.Popen(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin", "-stream_loop", "-1",
         "-i", str(config.MEDIA / scene.media.file), "-an", "-vf", look, "-frames:v", str(count),
         "-f", "rawvideo", "-pix_fmt", "bgr24", "-"],
        cwd=work, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, creationflags=QUIET,
    )
    try:
        for _ in range(count):
            data = process.stdout.read(width * height * 3)
            if len(data) < width * height * 3:
                raise RuntimeError("A video clip could not be read to its end. Pick another clip.")
            yield np.frombuffer(data, np.uint8).reshape(height, width, 3)
    finally:
        process.kill()
        process.stdout.close()
        process.wait()


def picture(scene: Scene, index: int, frames: int, first: int, count: int, size: tuple[int, int], work: Path):
    """`count` frames of a scene, beginning at `first`."""
    if scene.media is None:
        return itertools.repeat(np.full((size[1], size[0], 3), (0x1D, 0x19, 0x17), np.uint8), count)
    if scene.media.kind == "image":
        return still(scene, index, frames, first, count, size)
    return clip(scene, first, count, size, work)


def draw(project: Project, spans: list[dict], lines: list[dict], total: int, index: int, work: Path,
         cancel: Event, on_frame) -> None:
    """One finished piece: from where this scene starts to where the next one does.

    The end of the scene before is drawn again for the crossfade, so pieces join
    without another pass and a long video needs no more memory than a short one.
    """
    if cancel.is_set():
        raise Cancelled
    size = SIZES[project.aspect]
    span = spans[index]
    overlap = span["overlap"]
    count = (spans[index + 1]["start"] if index + 1 < len(spans) else total) - span["start"]
    edge = min(12, max(1, total // 4))

    def frames():
        here = picture(project.scenes[index], index, span["frames"], 0, count, size, work)
        before = iter(())
        if overlap:
            old = spans[index - 1]
            before = picture(project.scenes[index - 1], index - 1, old["frames"],
                             span["start"] - old["start"], overlap, size, work)
        try:
            for number, frame in enumerate(here):
                if number < overlap:
                    part = number / overlap
                    frame = cv2.addWeighted(next(before), 1 - part, frame, part, 0)
                at = span["start"] + number
                light = min(1, at / edge, (total - 1 - at) / edge)
                if light < 1:
                    frame = cv2.convertScaleAbs(frame, alpha=light)
                yield frame.data
                if on_frame and number % 10 == 9:
                    on_frame(number + 1)
        finally:
            for source in (here, before):
                if hasattr(source, "close"):
                    source.close()

    look = "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p"
    if lines:
        begin = span["start"] / FPS
        (work / f"{index}.ass").write_text(to_ass(project, lines, begin, begin + count / FPS), encoding="utf-8")
        look += f",ass={index}.ass:fontsdir=fonts"
    run(["-f", "rawvideo", "-pix_fmt", "bgr24", "-s", f"{size[0]}x{size[1]}", "-r", str(FPS), "-i", "-",
         "-vf", look, "-c:v", "libx264", "-preset", "veryfast", "-crf", "19", "-bf", "0",
         "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
         "-video_track_timescale", "30000", f"{index}.mp4"], work, cancel, frames())
    if on_frame:
        on_frame(count)


def voice_track(project: Project, spans: list[dict], total: int, work: Path, cancel: Event) -> bool:
    """Write every voice at its place in one file, one after another."""
    rate = 48000
    if not any(s.voice for s in project.scenes):
        return False
    at = 0
    # RF64 has no 4 GB ceiling.
    with soundfile.SoundFile(work / "voice.wav", "w", rate, 1, "PCM_16", format="RF64") as out:
        def silence(until: int) -> None:
            nonlocal at
            while at < until:
                size = min(until - at, rate * 60)
                out.write(np.zeros(size, dtype="float32"))
                at += size

        for scene, span in zip(project.scenes, spans):
            if not scene.voice:
                continue
            if cancel.is_set():
                raise Cancelled
            source = config.VOICE / f"{scene.voice.id}.wav"
            if soundfile.info(source).samplerate != rate:
                run(["-i", str(source), "-ar", str(rate), "-ac", "1", "resampled.wav"], work, cancel)
                source = work / "resampled.wav"
            silence(round((span["start"] / FPS + LEAD) * rate))
            for block in soundfile.blocks(source, rate * 60, dtype="float32"):
                out.write(block)
                at += len(block)
        silence(round(total / FPS * rate))
    return True


def sound(project: Project, spans: list[dict], total: int, work: Path, cancel: Event) -> bool:
    """The voices, with the music dipping under them."""
    seconds = total / FPS
    voiced = voice_track(project, spans, total, work, cancel)
    if not voiced and not project.music:
        return False
    inputs = ["-i", "voice.wav"] if voiced else []
    graph = []
    if voiced:
        graph.append("[0:a]aformat=sample_rates=48000:channel_layouts=stereo[voice]")
    if project.music:
        inputs += ["-stream_loop", "-1", "-i", str(config.MEDIA / f"{project.music.id}.mp3")]
        out = min(2.0, seconds / 3)
        graph.append(
            f"[{int(voiced)}:a]aformat=sample_rates=48000:channel_layouts=stereo,atrim=0:{seconds:.4f},"
            f"volume={project.music.volume:.3f},afade=t=in:d=0.5,"
            f"afade=t=out:st={seconds - out:.3f}:d={out:.3f}[music]"
        )
    level = "loudnorm=I=-15:TP=-1.5,aresample=48000[sound]"
    if voiced and project.music:
        graph += [
            "[voice]asplit=2[say][key]",
            "[music][key]sidechaincompress=threshold=0.02:ratio=6:attack=80:release=600[under]",
            f"[say][under]amix=inputs=2:normalize=0,{level}",
        ]
    else:
        graph.append(f"[voice]{level}" if voiced else "[music]anull[sound]")
    run([*inputs, "-filter_complex", ";".join(graph), "-map", "[sound]", "-t", f"{seconds:.4f}",
         "-c:a", "aac", "-b:a", "192k", "sound.m4a"], work, cancel)
    return True


def render(project: Project, target: Path, cancel: Event, report) -> float:
    spans, total = layout(project)
    if not total:
        raise ValueError("Add a scene first.")
    work = config.TEMP / uuid.uuid4().hex
    work.mkdir(parents=True)
    count = len(spans)
    lines = caption_lines(project)
    drawn = [0] * count
    finished = 0
    began = time.monotonic()
    try:
        if lines:
            shutil.copytree(config.FONTS, work / "fonts")

        def piece(index: int) -> None:
            nonlocal finished

            def moved(frame: int) -> None:
                drawn[index] = frame
                part = sum(drawn) / total
                spent = time.monotonic() - began
                left = f", {clock(spent / part - spent)} left" if spent > 5 and part > 0.02 else ""
                report(97 * part, f"Scene {min(finished + 1, count)} of {count}{left}")

            draw(project, spans, lines, total, index, work, cancel, moved)
            finished += 1

        with ThreadPoolExecutor(3 if (os.cpu_count() or 2) > 4 else 2) as pool:
            audio = pool.submit(sound, project, spans, total, work, cancel)
            jobs = [audio, *(pool.submit(piece, i) for i in range(count))]
            try:
                for job in as_completed(jobs):
                    job.result()
            except BaseException:
                cancel.set()
                pool.shutdown(cancel_futures=True)
                raise
        report(98, "Putting the video together")
        (work / "pieces.txt").write_text("".join(f"file {i}.mp4\n" for i in range(count)), "utf-8")
        voiced = audio.result()
        run(["-f", "concat", "-i", "pieces.txt", *(["-i", "sound.m4a"] if voiced else []),
             "-map", "0:v", *(["-map", "1:a"] if voiced else []), "-c", "copy",
             "-movflags", "+faststart", "video.mp4"], work, cancel)
        (work / "video.mp4").replace(target)
        return total / FPS
    finally:
        shutil.rmtree(work, ignore_errors=True)


def clock(seconds: float) -> str:
    whole = max(1, round(seconds))
    return f"{whole // 60} min {whole % 60} s" if whole >= 60 else f"{whole} s"


class Renderer:
    """One render at a time, in the background."""

    def __init__(self) -> None:
        self.lock = Lock()
        self.pool = ThreadPoolExecutor(1)
        self.jobs: dict[str, Job] = {}
        self.stops: dict[str, Event] = {}

    def active(self) -> Job | None:
        return next((j for j in self.jobs.values() if j.status == "rendering"), None)

    def start(self, project_id: str, project: Project) -> Job | None:
        with self.lock:
            if self.active():
                return None
            job = Job(id=uuid.uuid4().hex, project_id=project_id)
            self.jobs[job.id] = job
            self.stops[job.id] = Event()
            while len(self.jobs) > 50:
                old = next(iter(self.jobs))
                del self.jobs[old], self.stops[old]
        self.pool.submit(self._work, job, project)
        return job

    def cancel(self, key: str) -> Job | None:
        if key in self.stops and self.jobs[key].status == "rendering":
            self.stops[key].set()
        return self.jobs.get(key)

    def _work(self, job: Job, project: Project) -> None:
        def report(progress: float, message: str) -> None:
            job.progress = max(job.progress, min(99, int(progress)))
            job.message = message

        target = config.EXPORTS / f"{job.id}.mp4"
        stop = self.stops[job.id]
        try:
            seconds = render(project, target, stop, report)
            job.export = store.add_export(job.id, job.project_id, project.aspect, seconds, target.stat().st_size)
            job.progress, job.message, job.status = 100, "Ready", "completed"
        except Cancelled:
            job.message, job.status = "Stopped", "cancelled"
        except Exception as error:
            log.exception("Render failed")
            target.unlink(missing_ok=True)
            job.error, job.status = str(error), "failed"
