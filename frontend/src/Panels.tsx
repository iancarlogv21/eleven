import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { SHAPE, clock, neededSeconds, sceneSeconds, voiceIsOld } from "./timing";
import type { CaptionStyle, Found, Look, Motion, Project, Scene, Status } from "./types";
import { Choice, FilePick } from "./ui";

const MOTIONS: { value: Motion; label: string }[] = [
  { value: "auto", label: "Varied" }, { value: "zoom_in", label: "Zoom in" }, { value: "zoom_out", label: "Zoom out" },
  { value: "pan_left", label: "Pan left" }, { value: "pan_right", label: "Pan right" }, { value: "still", label: "Still" },
];

function Pictures({ scene, project, status, patch, onError, onKeys }: {
  scene: Scene; project: Project; status: Status;
  patch: (part: Partial<Scene>, tag?: string) => void; onError: (text: string) => void; onKeys: () => void;
}) {
  const [query, setQuery] = useState(scene.keyword);
  const [kind, setKind] = useState<Look>(status.pexels ? project.look : "image");
  const [found, setFound] = useState<Found[] | null>(null);
  const [busy, setBusy] = useState("");
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);

  const search = async (what = kind) => {
    if (query.trim().length < 2) return;
    stop.current?.abort();
    const control = (stop.current = new AbortController());
    setBusy("search");
    if (query !== scene.keyword) patch({ keyword: query.trim() }, "keyword");
    try {
      setFound(await api.search(query, what, project.aspect, control.signal));
    } catch (e) {
      if (control.signal.aborted) return;
      onError((e as Error).message);
      setFound(null);
    }
    setBusy("");
  };
  const get = async (key: string, work: () => Promise<Scene["media"]>) => {
    setBusy(key);
    try {
      patch({ media: await work(), focus_x: 0.5, focus_y: 0.5 });
    } catch (e) {
      onError((e as Error).message);
    }
    setBusy("");
  };

  return (
    <section>
      <h3>Picture</h3>
      {scene.media && (
        <figure>
          <div
            className="focus" role="group" aria-label="Focus point"
            style={{ aspectRatio: `${scene.media.width} / ${scene.media.height}` }}
            onPointerDown={(e) => {
              const box = e.currentTarget;
              box.setPointerCapture(e.pointerId);
              const at = (x: number, y: number) => {
                const r = box.getBoundingClientRect();
                const part = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 100) / 100;
                patch({ focus_x: part((x - r.left) / r.width), focus_y: part((y - r.top) / r.height) }, "focus");
              };
              at(e.clientX, e.clientY);
              const move = (m: PointerEvent) => at(m.clientX, m.clientY);
              box.addEventListener("pointermove", move);
              box.addEventListener("lostpointercapture", () => box.removeEventListener("pointermove", move), { once: true });
            }}
          >
            <img src={`/files/media/${scene.media.thumb}`} alt="" draggable={false} />
            <span style={{ left: `${scene.focus_x * 100}%`, top: `${scene.focus_y * 100}%` }} />
          </div>
          <figcaption>
            Click the part that must stay in view.
            {scene.media.credit && (
              <> By <a href={scene.media.credit.url} target="_blank" rel="noreferrer">{scene.media.credit.author}</a>, {scene.media.credit.source}.</>
            )}
          </figcaption>
        </figure>
      )}
      <form className="row" onSubmit={(e) => { e.preventDefault(); void search(); }}>
        <input
          aria-label="Search for a picture" type="search" value={query} maxLength={100}
          placeholder="What it should show" onChange={(e) => setQuery(e.target.value)}
        />
        <button disabled={query.trim().length < 2 || busy === "search"}>{busy === "search" ? "Searching" : "Search"}</button>
      </form>
      {status.pexels ? (
        <Choice
          label="Look for" value={kind}
          options={[{ value: "image", label: "Photos" }, { value: "video", label: "Video clips" }]}
          onChange={(k) => { setKind(k); void search(k); }}
        />
      ) : (
        <p className="hint">Free photo search, 10 new searches a day. <button className="link" onClick={onKeys}>Add a Pexels key</button> for more photos and clips.</p>
      )}
      {found && (found.length ? (
        <div className={`grid ${SHAPE[project.aspect]}`}>
          {found.map((f) => (
            <button
              key={f.id} title={f.alt} aria-label={`Use: ${f.alt}`} disabled={!!busy} data-busy={busy === f.id}
              onClick={() => get(f.id, () => api.take(f.id))}
            >
              <img src={f.thumb} alt="" loading="lazy" onError={(e) => (e.currentTarget.parentElement!.hidden = true)} />
              {f.seconds > 0 && <span>{clock(f.seconds)}</span>}
            </button>
          ))}
        </div>
      ) : <p className="hint">Nothing found. Try fewer or simpler words.</p>)}
      <div className="row">
        <FilePick accept="image/*,video/*" disabled={!!busy} onPick={(file) => get("upload", () => api.upload(file))}>
          {busy === "upload" ? "Adding it" : "Use my own file"}
        </FilePick>
        {scene.media && <button onClick={() => patch({ media: null })}>Remove picture</button>}
      </div>
      {scene.image_prompt && (
        <details>
          <summary>Prompt for an image generator</summary>
          <p>{scene.image_prompt}</p>
          <button onClick={() => void navigator.clipboard.writeText(scene.image_prompt)}>Copy prompt</button>
        </details>
      )}
      {scene.media?.kind !== "video" && (
        <label className="field">
          <span className="label">Camera</span>
          <select value={scene.motion} onChange={(e) => patch({ motion: e.target.value as Motion })}>
            {MOTIONS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
        </label>
      )}
    </section>
  );
}

function VoiceBox({ scene, project, status, speaking, patch, onError, quiet }: {
  scene: Scene; project: Project; status: Status; speaking: boolean;
  patch: (part: Partial<Scene>, tag?: string) => void; onError: (text: string) => void; quiet: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [recorder, setRecorder] = useState<MediaRecorder | null>(null);
  const kept = useRef(true);
  const active = useRef<MediaRecorder | null>(null);
  useEffect(() => {
    kept.current = true;
    return () => {
      kept.current = false;
      if (active.current?.state === "recording") active.current.stop();
    };
  }, []);

  const get = async (work: () => Promise<Scene["voice"]>) => {
    setBusy(true);
    try {
      patch({ voice: await work() });
    } catch (e) {
      onError((e as Error).message);
    }
    setBusy(false);
  };

  const record = async () => {
    quiet();
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true } });
    } catch {
      onError("The microphone is blocked or missing. Allow it in the browser, then try again.");
      return;
    }
    const machine = new MediaRecorder(stream);
    const parts: Blob[] = [];
    machine.ondataavailable = (e) => parts.push(e.data);
    machine.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      active.current = null;
      if (!kept.current) return;
      setRecorder(null);
      void get(() => api.record(new Blob(parts, { type: machine.mimeType }), scene.narration));
    };
    machine.start();
    active.current = machine;
    setRecorder(machine);
  };

  const wait = busy || speaking;
  const old = voiceIsOld(scene, project);
  const speaker = status.speakers.find((s) => s.id === scene.voice?.speaker)?.name;
  return (
    <section>
      <h3>Voice</h3>
      {recorder ? (
        <>
          <p className="read">{scene.narration || "Say what this scene needs."}</p>
          <button className="red" onClick={() => recorder.stop()}>Stop recording</button>
        </>
      ) : (
        <>
          <p className="hint">
            {wait ? "Making the voice." : !scene.voice ? "This scene has no voice yet."
              : old ? "The words or the voice changed. Make it again to match."
                : `${scene.voice.source === "recorded" ? "Your recording" : speaker}, ${scene.voice.seconds.toFixed(1)} seconds.`}
          </p>
          <div className="row">
            <button
              className={!scene.voice || old ? "dark" : undefined} disabled={wait || !scene.narration.trim()}
              onClick={() => get(() => api.say(scene.narration, project.speaker, project.speed))}
            >{scene.voice ? "Make it again" : "Make the voice"}</button>
            <button disabled={wait} onClick={record}>Record mine</button>
            {scene.voice && <button disabled={wait} onClick={() => patch({ voice: null })}>Remove</button>}
          </div>
        </>
      )}
    </section>
  );
}

export function ScenePanel(props: {
  scene: Scene; index: number; count: number; project: Project; status: Status; speaking: boolean;
  patch: (part: Partial<Scene>, tag?: string) => void;
  onAdd: () => void; onCopy: () => void; onRemove: () => void; onMove: (by: number) => void;
  onError: (text: string) => void; onKeys: () => void; quiet: () => void;
}) {
  const { scene, index, count, patch } = props;
  const least = scene.voice ? neededSeconds(scene) : 1;
  return (
    <>
      <section className="scene-head">
        <h2>Scene {index + 1}</h2>
        <div className="row">
          <button disabled={index === 0} onClick={() => props.onMove(-1)}>Earlier</button>
          <button disabled={index === count - 1} onClick={() => props.onMove(1)}>Later</button>
          <button onClick={props.onAdd} aria-label="Add a scene after this">Add</button>
          <button onClick={props.onCopy}>Copy</button>
          <button onClick={props.onRemove}>Delete</button>
        </div>
      </section>
      <Pictures {...props} />
      <VoiceBox {...props} />
      <section>
        <h3>Length</h3>
        <div className="row">
          <label className="inline">
            <input
              type="number" aria-label="Seconds" step={0.5} min={Math.ceil(least * 10) / 10} max={7200}
              value={Math.round(sceneSeconds(scene) * 10) / 10}
              onChange={(e) => {
                const seconds = +e.target.value;
                if (seconds >= 1 && seconds <= 7200) patch({ seconds }, "length");
              }}
            /> seconds
          </label>
          {scene.seconds !== null && (
            <button onClick={() => patch({ seconds: null })}>{scene.voice ? "Match the voice" : "Match the words"}</button>
          )}
        </div>
      </section>
    </>
  );
}

export function VideoPanel({ project, status, edit, onError, onKeys, todo, sayAll, findAll }: {
  project: Project; status: Status;
  edit: (make: (p: Project) => Project, tag?: string) => void;
  onError: (text: string) => void; onKeys: () => void;
  todo: { noVoice: number; oldVoice: number; noPicture: number; still: number; speaking: number; looking: number };
  sayAll: () => void; findAll: (swap?: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const set = (part: Partial<Project>, tag?: string) => edit((p) => ({ ...p, ...part }), tag);
  const voices = todo.noVoice + todo.oldVoice;
  const scenes = (n: number) => `${n} ${n === 1 ? "scene" : "scenes"}`;
  return (
    <>
      <section>
        <h2>Whole video</h2>
        <Choice
          label="Shape" value={project.aspect} onChange={(aspect) => set({ aspect })}
          options={[{ value: "16:9", label: "Wide" }, { value: "9:16", label: "Tall" }, { value: "1:1", label: "Square" }]}
        />
        <Choice
          label="Between scenes" value={project.transition} onChange={(transition) => set({ transition })}
          options={[{ value: "fade", label: "Fade" }, { value: "cut", label: "Cut" }]}
        />
        {status.pexels && (
          <Choice
            label="New scenes show" value={project.look} onChange={(look) => set({ look })}
            options={[{ value: "video", label: "Moving clips" }, { value: "image", label: "Photos" }]}
          />
        )}
        {todo.noPicture > 0 && (
          <button disabled={todo.looking > 0} onClick={() => findAll()}>
            {todo.looking ? `Finding pictures, ${todo.looking} left` : `Find pictures for ${scenes(todo.noPicture)}`}
          </button>
        )}
        {todo.still > 0 && !todo.noPicture && (
          <button disabled={todo.looking > 0} onClick={() => findAll(true)}>
            {todo.looking ? `Looking for clips, ${todo.looking} left` : `Swap ${todo.still} ${todo.still === 1 ? "photo" : "photos"} for moving clips`}
          </button>
        )}
      </section>
      <section>
        <h3>Captions</h3>
        <Choice<CaptionStyle>
          label="Style" value={project.captions} onChange={(captions) => set({ captions })}
          options={[
            { value: "clean", label: "Clean" }, { value: "box", label: "Boxed" },
            { value: "bold", label: "Word by word" }, { value: "none", label: "Off" },
          ]}
        />
        {project.captions !== "none" && (
          <Choice
            label="Place" value={project.caption_place} onChange={(caption_place) => set({ caption_place })}
            options={[{ value: "bottom", label: "Bottom" }, { value: "middle", label: "Middle" }]}
          />
        )}
      </section>
      <section>
        <h3>Voice</h3>
        <label className="field">
          <span className="label">Speaker</span>
          <select value={project.speaker} onChange={(e) => set({ speaker: e.target.value })}>
            {status.speakers.map((s) => <option key={s.id} value={s.id}>{s.name}: {s.about}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="label">Speed, {project.speed.toFixed(2)}x</span>
          <input
            type="range" min={0.7} max={1.4} step={0.05} value={project.speed}
            onChange={(e) => set({ speed: +e.target.value }, "speed")}
          />
        </label>
        <p className="hint">These voices speak English. For Filipino, record your own voice in each scene.</p>
        {voices > 0 && (
          <button className="dark" disabled={todo.speaking > 0} onClick={sayAll}>
            {todo.speaking ? `Making voices, ${todo.speaking} left` : `Make the voice of ${scenes(voices)}`}
          </button>
        )}
      </section>
      <section>
        <h3>Music</h3>
        {project.music ? (
          <>
            <p className="hint">{project.music.name}. It gets quieter while someone speaks.</p>
            <label className="field">
              <span className="label">Volume, {Math.round(project.music.volume * 100)}%</span>
              <input
                type="range" min={0} max={1} step={0.01} value={project.music.volume}
                onChange={(e) => {
                  const volume = +e.target.value;
                  edit((p) => (p.music ? { ...p, music: { ...p.music, volume } } : p), "volume");
                }}
              />
            </label>
            <button onClick={() => set({ music: null })}>Remove music</button>
          </>
        ) : (
          <>
            <p className="hint">Add a song you have the right to use.</p>
            <FilePick
              accept="audio/*" disabled={busy}
              onPick={async (file) => {
                setBusy(true);
                try {
                  const music = await api.music(file);
                  set({ music });
                } catch (e) {
                  onError((e as Error).message);
                }
                setBusy(false);
              }}
            >{busy ? "Adding it" : "Add music"}</FilePick>
          </>
        )}
      </section>
      <section>
        <h3>Keys</h3>
        <p className="hint">Gemini is {status.gemini ? "on" : "off"}. Pexels is {status.pexels ? "on" : "off"}.</p>
        <button onClick={onKeys}>Change keys</button>
      </section>
    </>
  );
}
