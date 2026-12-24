import { useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { usePlayer } from "../src/player";
import Stage from "../src/Stage";
import Timeline from "../src/Timeline";
import { FPS, layout } from "../src/timing";
import type { Aspect, CaptionStyle, Project } from "../src/types";
import { Choice } from "../src/ui";
import sample from "./sample.json";

const first = sample as unknown as Project;

// eslint-disable-next-line react/only-export-components
function Demo() {
  const [project, setProject] = useState(first);
  const [selected, setSelected] = useState(first.scenes[0].id);
  const { spans, total } = useMemo(() => layout(project), [project]);
  const player = usePlayer(project, spans, total);
  const index = project.scenes.findIndex((s) => s.id === selected);
  const set = (part: Partial<Project>) => setProject((p) => ({ ...p, ...part }));
  const move = (id: string, to: number) =>
    setProject((p) => {
      const scene = p.scenes.find((s) => s.id === id)!;
      return { ...p, scenes: p.scenes.filter((s) => s.id !== id).toSpliced(to, 0, scene) };
    });
  return (
    <div className="demo">
      <div className="demo-top">
        <Stage project={project} spans={spans} total={total} player={player} />
        <div className="demo-side">
          <Choice<Aspect>
            label="Shape" value={project.aspect}
            onChange={(aspect) => set({ aspect, captions: aspect === "16:9" ? "clean" : "bold" })}
            options={[{ value: "16:9", label: "Wide" }, { value: "9:16", label: "Tall" }, { value: "1:1", label: "Square" }]}
          />
          <Choice<CaptionStyle>
            label="Captions" value={project.captions} onChange={(captions) => set({ captions })}
            options={[
              { value: "clean", label: "Clean" }, { value: "box", label: "Boxed" }, { value: "bold", label: "Word by word" },
            ]}
          />
          <Choice
            label="Between scenes" value={project.transition} onChange={(transition) => set({ transition })}
            options={[{ value: "fade", label: "Fade" }, { value: "cut", label: "Cut" }]}
          />
          <div className="field">
            <span className="label">Scene {index + 1}</span>
            <p className="read">{project.scenes[index].narration}</p>
            <div className="row">
              <button disabled={index === 0} onClick={() => move(selected, index - 1)}>Earlier</button>
              <button disabled={index === project.scenes.length - 1} onClick={() => move(selected, index + 1)}>Later</button>
              <button disabled={project === first} onClick={() => setProject(first)}>Start over</button>
            </div>
          </div>
        </div>
      </div>
      <Timeline
        project={project} spans={spans} total={total} player={player} selected={selected}
        onSelect={(id) => {
          setSelected(id);
          const span = spans[project.scenes.findIndex((s) => s.id === id)];
          if (!player.playing) player.seek((span.start + span.overlap) / FPS + 0.02);
        }}
        onMove={move}
        onLength={(id, seconds) =>
          setProject((p) => ({ ...p, scenes: p.scenes.map((s) => (s.id === id ? { ...s, seconds } : s)) }))}
      />
    </div>
  );
}

export function start(room: HTMLElement) {
  room.textContent = "";
  createRoot(room).render(<Demo />);
}
