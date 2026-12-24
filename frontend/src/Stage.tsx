import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import type { Player } from "./player";
import { FPS, SHAPE, captionLines, clock, motionOf, type Span } from "./timing";
import type { Project } from "./types";

// Same numbers as TEXT and BOTTOM in backend/app/captions.py.
const TEXT = {
  clean: { "16:9": 4.6, "9:16": 3.4, "1:1": 5 },
  box: { "16:9": 4.2, "9:16": 3.1, "1:1": 4.6 },
  bold: { "16:9": 9, "9:16": 7, "1:1": 11 },
};
const BOTTOM = { "16:9": 8, "9:16": 22, "1:1": 9 };
const EDGE = 12;

export default function Stage({ project, spans, total, player }: {
  project: Project; spans: Span[]; total: number; player: Player;
}) {
  const [near, setNear] = useState(0);
  const layers = useRef(new Map<number, HTMLElement>());
  const shade = useRef<HTMLDivElement>(null);
  const time = useRef<HTMLSpanElement>(null);
  const [said, setSaid] = useState({ line: -1, word: -1 });
  const settled = useDeferredValue(project);
  const lines = useMemo(() => captionLines(settled), [settled]);

  useEffect(
    () =>
      player.watch((seconds, playing) => {
        const frame = Math.min(seconds * FPS, Math.max(0, total - 1));
        let current = spans.length - 1;
        while (current > 0 && spans[current].start > frame) current--;
        setNear(current);
        for (const [index, layer] of layers.current) {
          const span = spans[index];
          if (!span) continue;
          const on = frame - span.start;
          const visible = on >= 0 && on < span.frames;
          layer.style.visibility = visible ? "visible" : "hidden";
          const picture = layer.firstElementChild as HTMLElement | null;
          if (picture instanceof HTMLVideoElement) {
            const want = picture.duration ? (on / FPS) % picture.duration : 0;
            if (visible && Math.abs(picture.currentTime - want) > (playing ? 0.35 : 0.02)) picture.currentTime = want;
            if (visible && playing && picture.paused) void picture.play().catch(() => {});
            if ((!visible || !playing) && !picture.paused) picture.pause();
          }
          if (!visible) continue;
          layer.style.opacity = span.overlap ? String(Math.min(1, on / span.overlap)) : "1";
          const scene = project.scenes[index];
          if (!(picture instanceof HTMLImageElement) || !scene) continue;
          const p = on / Math.max(1, span.frames - 1);
          const eased = p * p * (3 - 2 * p);
          const move = motionOf(scene, index);
          const zoom =
            move === "zoom_in" ? 1 + 0.12 * eased : move === "zoom_out" ? 1.12 - 0.12 * eased : move === "still" ? 1 : 1.12;
          const x = move === "pan_left" ? 1 - eased : move === "pan_right" ? eased : scene.focus_x;
          picture.style.transformOrigin = `${x * 100}% ${scene.focus_y * 100}%`;
          picture.style.transform = `scale(${zoom})`;
        }
        if (shade.current) {
          const dark = playing ? Math.max(1 - frame / EDGE, (frame - (total - 1 - EDGE)) / EDGE, 0) : 0;
          shade.current.style.opacity = String(Math.min(1, dark));
        }
        if (time.current) time.current.textContent = clock(seconds, true);
        const line = lines.findIndex((l) => seconds >= l.start && seconds < l.end);
        const word = line < 0 ? -1 : lines[line].words.findLastIndex((w) => seconds >= w.start);
        setSaid((s) => (s.line === line && s.word === word ? s : { line, word }));
      }),
    [player, project, spans, total, lines, near],
  );

  const line = lines[said.line];
  const style = project.captions;
  return (
    <section className="stage" aria-label="Preview">
      <div className="stage-room">
        <div className={`screen ${SHAPE[project.aspect]}`} onClick={player.toggle}>
          {project.scenes.map((scene, i) =>
            Math.abs(i - near) > 1 ? null : (
              <div
                key={scene.id}
                className="layer"
                ref={(el) => {
                  if (!el) return;
                  layers.current.set(i, el);
                  return () => void layers.current.delete(i);
                }}
              >
                {scene.media?.kind === "image" && (
                  <img
                    src={`/files/media/${scene.media.file}`} alt="" draggable={false}
                    style={{ objectPosition: `${scene.focus_x * 100}% ${scene.focus_y * 100}%` }}
                  />
                )}
                {scene.media?.kind === "video" && (
                  <video
                    src={`/files/media/${scene.media.file}`} muted loop playsInline preload="auto"
                    style={{ objectPosition: `${scene.focus_x * 100}% ${scene.focus_y * 100}%` }}
                  />
                )}
              </div>
            ),
          )}
          <div ref={shade} className="shade" />
          {line && style !== "none" && (
            <p
              className={`caption ${style} ${project.caption_place}`}
              style={{
                fontSize: `${TEXT[style][project.aspect]}cqh`,
                bottom: project.caption_place === "bottom" ? `${BOTTOM[project.aspect]}cqh` : undefined,
              }}
            >
              <span>
                {style === "bold"
                  ? line.words.map((w, i) => (
                      <span key={i} className={i === said.word ? "lit" : undefined}>{w.text}{" "}</span>
                    ))
                  : line.words.map((w) => w.text).join(" ")}
              </span>
            </p>
          )}
        </div>
      </div>
      <div className="transport">
        <button className="play" onClick={player.toggle} disabled={!total} aria-label={player.playing ? "Pause" : "Play"}>
          <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
            <path d={player.playing ? "M5 3h3.5v14H5zM11.500 3H15v14h-3.500z" : "M5 2.500v15L17 10z"} fill="currentColor" />
          </svg>
        </button>
        <span className="time"><span ref={time}>0:00.0</span> / {clock(total / FPS, true)}</span>
      </div>
    </section>
  );
}
