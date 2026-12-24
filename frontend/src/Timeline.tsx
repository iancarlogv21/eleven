import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { PEAKS, loadShape, type Player } from "./player";
import { FPS, LEAD, clock, neededSeconds, sceneSeconds, type Span } from "./timing";
import type { Project, Scene, Voice } from "./types";

const PAD = 20;

function Wave({ voice, scale }: { voice: Voice; scale: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const width = Math.max(1, Math.round(voice.seconds * scale));
  useEffect(() => {
    let live = true;
    loadShape(voice.id).then((shape) => {
      const el = canvas.current;
      if (!live || !el) return;
      const ratio = Math.min(2, devicePixelRatio, 16000 / width);
      el.width = width * ratio;
      el.height = 28 * ratio;
      const pen = el.getContext("2d")!;
      pen.scale(ratio, ratio);
      pen.fillStyle = "#5d646d";
      for (let x = 0; x < width; x += 3) {
        const first = Math.floor((x / scale) * PEAKS);
        const last = Math.max(first + 1, Math.floor(((x + 3) / scale) * PEAKS));
        const height = Math.max(1.5, Math.min(1, Math.max(0, ...shape.slice(first, last)) * 1.6) * 26);
        pen.fillRect(x, 14 - height / 2, 1.5, height);
      }
    }, () => {});
    return () => {
      live = false;
    };
  }, [voice.id, width, scale]);
  return <canvas ref={canvas} style={{ width, left: LEAD * scale }} />;
}

export default function Timeline({ project, spans, total, player, selected, onSelect, onMove, onLength }: {
  project: Project; spans: Span[]; total: number; player: Player; selected: string;
  onSelect: (id: string) => void;
  onMove: (id: string, to: number) => void;
  onLength: (id: string, seconds: number) => void;
}) {
  const room = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(48);
  const [drag, setDrag] = useState<{ id: string; to: number; x: number } | null>(null);
  const seconds = total / FPS;
  const width = seconds * scale;

  useEffect(
    () =>
      player.watch((at, playing) => {
        if (!head.current || !room.current) return;
        const x = PAD + at * scale;
        head.current.style.transform = `translateX(${x}px)`;
        const box = room.current;
        if (playing && (x > box.scrollLeft + box.clientWidth - 60 || x < box.scrollLeft)) box.scrollLeft = x - 80;
      }),
    [player, scale, total],
  );

  const fitting = () =>
    room.current && seconds ? Math.min(160, (room.current.clientWidth - PAD * 2) / seconds) : 48;
  const fit = () => setScale(fitting());
  const least = Math.min(8, fitting());

  // Only the scenes in sight are drawn.
  const [view, setView] = useState({ from: 0, to: 4000 });
  const look = () => {
    const box = room.current!;
    const from = Math.floor((box.scrollLeft - PAD) / 400) * 400 - 400;
    const to = from + Math.ceil(box.clientWidth / 400) * 400 + 1200;
    setView((v) => (v.from === from && v.to === to ? v : { from, to }));
  };
  useLayoutEffect(() => {
    fit();
    const size = new ResizeObserver(look);
    size.observe(room.current!);
    return () => size.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Zoom around the playhead.
  useLayoutEffect(() => {
    const box = room.current!;
    const x = PAD + player.time() * scale;
    if (width + PAD * 2 > box.clientWidth) box.scrollLeft = x - box.clientWidth / 2;
    look();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scale]);

  const scrub = (e: React.PointerEvent<HTMLDivElement>) => {
    const ruler = e.currentTarget;
    ruler.setPointerCapture(e.pointerId);
    const go = (x: number) => player.seek((x - ruler.getBoundingClientRect().left) / scale);
    go(e.clientX);
    const move = (m: PointerEvent) => go(m.clientX);
    ruler.addEventListener("pointermove", move);
    ruler.addEventListener("lostpointercapture", () => ruler.removeEventListener("pointermove", move), { once: true });
  };

  const carry = (e: React.PointerEvent<HTMLButtonElement>, scene: Scene, index: number) => {
    if (e.button !== 0 || e.pointerType === "touch") return;
    const block = e.currentTarget;
    const from = e.clientX;
    let to = index;
    let moving = false;
    const move = (m: PointerEvent) => {
      if (!moving && Math.abs(m.clientX - from) < 6) return;
      if (!moving) block.setPointerCapture(e.pointerId);
      moving = true;
      const left = block.parentElement!.getBoundingClientRect().left;
      const x = (m.clientX - left) / scale;
      to = spans.filter((s, i) => i !== index && (s.start + s.frames / 2) / FPS < x).length;
      setDrag({ id: scene.id, to, x: m.clientX - from });
    };
    const drop = () => {
      removeEventListener("pointermove", move);
      setDrag(null);
      if (moving && to !== index) onMove(scene.id, to);
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", drop, { once: true });
  };

  const stretch = (e: React.PointerEvent<HTMLSpanElement>, scene: Scene) => {
    e.stopPropagation();
    const grip = e.currentTarget;
    grip.setPointerCapture(e.pointerId);
    const from = e.clientX;
    const was = sceneSeconds(scene);
    const short = scene.voice ? neededSeconds(scene) : 1;
    const move = (m: PointerEvent) =>
      onLength(scene.id, Math.round(Math.max(short, Math.min(7200, was + (m.clientX - from) / scale)) * 10) / 10);
    grip.addEventListener("pointermove", move);
    grip.addEventListener("lostpointercapture", () => grip.removeEventListener("pointermove", move), { once: true });
  };

  const step = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800].find((s) => s * scale >= 56) ?? 3600;
  const first = Math.max(0, Math.floor(view.from / scale / step));
  const last = Math.floor(Math.min(seconds, view.to / scale) / step);
  const ticks = Array.from({ length: Math.max(0, last - first + 1) }, (_, n) => first + n);
  const others = drag ? spans.filter((_, i) => project.scenes[i].id !== drag.id) : [];
  const mark = drag
    ? others[drag.to] ? others[drag.to].start : (others.at(-1)?.start ?? 0) + (others.at(-1)?.frames ?? 0)
    : 0;

  return (
    <section className="timeline" aria-label="Timeline">
      <div className="timeline-bar">
        <span>{project.scenes.length} {project.scenes.length === 1 ? "scene" : "scenes"}, {clock(seconds)}</span>
        <span className="grow" />
        <button className="quiet" onClick={fit}>Fit</button>
        <label>
          Zoom
          <input
            type="range" min={Math.log(least)} max={Math.log(160)} step="any" value={Math.log(scale)}
            onChange={(e) => setScale(Math.exp(+e.target.value))}
          />
        </label>
      </div>
      <div className="timeline-room" ref={room} onScroll={look}>
        <div className="track" style={{ width: width + PAD * 2 }}>
          <div className="ruler" style={{ left: PAD, width }} onPointerDown={scrub}>
            {ticks.map((i) => (
              <span key={i} style={{ left: i * step * scale }}>{clock(i * step)}</span>
            ))}
          </div>
          <div className="blocks" style={{ left: PAD, width }}>
            {project.scenes.map((scene, i) => {
              const span = spans[i];
              const next = spans[i + 1];
              const long = ((next ? next.start : span.start + span.frames) - span.start) / FPS;
              const x = (span.start / FPS) * scale;
              if (drag?.id !== scene.id && (x > view.to || x + long * scale < view.from)) return null;
              const dragged = drag?.id === scene.id;
              return (
                <button
                  key={scene.id}
                  className={dragged ? "block dragged" : "block"}
                  aria-current={scene.id === selected}
                  aria-label={`Scene ${i + 1}: ${scene.narration || "no words yet"}`}
                  style={{
                    left: x, width: Math.max(4, long * scale - 2),
                    transform: dragged ? `translateX(${drag.x}px)` : undefined,
                  }}
                  onClick={() => onSelect(scene.id)}
                  onPointerDown={(e) => carry(e, scene, i)}
                >
                  <span
                    className="film"
                    style={scene.media ? { backgroundImage: `url(/files/media/${scene.media.thumb})` } : undefined}
                  />
                  <span className="wave">{scene.voice && <Wave voice={scene.voice} scale={scale} />}</span>
                  <span className="grip" title="Drag to change the length" onPointerDown={(e) => stretch(e, scene)} />
                </button>
              );
            })}
            {drag && <span className="drop" style={{ left: (mark / FPS) * scale - 2 }} />}
          </div>
          <div className="head" ref={head} />
        </div>
      </div>
    </section>
  );
}
