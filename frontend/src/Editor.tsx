import { memo, useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { api } from "./api";
import Export from "./Export";
import { begin, change } from "./history";
import Publish from "./Publish";
import { canMove, choices, kinds } from "./pick";
import { ScenePanel, VideoPanel } from "./Panels";
import { usePlayer } from "./player";
import Stage from "./Stage";
import { FPS, layout, sceneSeconds, voiceIsOld } from "./timing";
import Timeline from "./Timeline";
import type { Project, SavedProject, Scene, Status } from "./types";
import { Keys, Notice } from "./ui";

type Tab = "script" | "scene" | "video" | "publish";

const strip = ({ id: _i, created_at: _c, updated_at: _u, ...project }: SavedProject): Project => project;

const Row = memo(function Row({ scene, index, current, finding, voicing, old, select, patch }: {
  scene: Scene; index: number; current: boolean; finding: boolean; voicing: boolean; old: boolean;
  select: (id: string) => void; patch: (id: string, part: Partial<Scene>, tag?: string) => void;
}) {
  return (
    <li aria-current={current}>
      <button className="thumb" aria-label={`Show scene ${index + 1}`} onClick={() => select(scene.id)}>
        {scene.media ? <img src={`/files/media/${scene.media.thumb}`} alt="" loading="lazy" /> : finding ? <span className="wait" /> : null}
      </button>
      <div>
        <textarea
          aria-label={`Words of scene ${index + 1}`} value={scene.narration} rows={1} placeholder="What the voice says"
          onFocus={() => !current && select(scene.id)}
          onChange={(e) => patch(scene.id, { narration: e.target.value }, "words")}
        />
        {voicing ? <small>Making the voice</small> : old ? <small className="old">The voice is from before the change</small> : null}
      </div>
    </li>
  );
});

export default function Editor({ saved, fresh, status, onStatus, onLeave }: {
  saved: SavedProject; fresh: boolean; status: Status;
  onStatus: (status: Status) => void; onLeave: () => void;
}) {
  const [history, send] = useReducer(change, saved, (s) => begin(strip(s)));
  const project = history.now;
  const [selected, setSelected] = useState(project.scenes[0]?.id ?? "");
  const [tab, setTab] = useState<Tab>("scene");
  const [voicing, setVoicing] = useState<Record<string, boolean>>({});
  const [finding, setFinding] = useState<Record<string, boolean>>({});
  const [error, setError] = useState("");
  const [open, setOpen] = useState<"" | "export" | "keys">("");
  const [saving, setSaving] = useState<"saved" | "saving" | "failed">("saved");
  const { spans, total } = useMemo(() => layout(project), [project]);
  const player = usePlayer(project, spans, total);
  const now = useRef(project);
  now.current = project;

  const index = Math.max(0, project.scenes.findIndex((s) => s.id === selected));
  const scene: Scene | undefined = project.scenes[index];

  const edit = useCallback(
    (make: (p: Project) => Project, tag?: string) => send({ type: "edit", make, tag, at: Date.now() }), [],
  );
  const patch = useCallback(
    (id: string, part: Partial<Scene>, tag?: string) =>
      edit((p) => ({ ...p, scenes: p.scenes.map((s) => (s.id === id ? { ...s, ...part } : s)) }), tag && `${id}${tag}`),
    [edit],
  );
  const arrive = useCallback(
    (id: string, part: Partial<Scene>) =>
      send({
        type: "quiet",
        make: (p) =>
          p.scenes.some((s) => s.id === id)
            ? { ...p, scenes: p.scenes.map((s) => (s.id === id ? { ...s, ...part } : s)) }
            : p,
      }),
    [],
  );

  // Save a moment after the last change, and at once when leaving.
  const stored = useRef(project);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const save = useCallback(() => {
    const work = async () => {
      const body = now.current;
      if (body === stored.current) return;
      setSaving("saving");
      try {
        await api.save(saved.id, body);
        stored.current = body;
        setSaving(now.current === body ? "saved" : "saving");
      } catch (e) {
        setSaving("failed");
        throw e;
      }
    };
    const next = queue.current.then(work, work);
    queue.current = next.catch(() => {});
    return next;
  }, [saved.id]);
  useEffect(() => {
    if (project === stored.current) return;
    setSaving("saving");
    const timer = setTimeout(() => void save().catch(() => {}), 700);
    return () => clearTimeout(timer);
  }, [project, save]);
  useEffect(() => {
    if (saving === "saved") return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [saving]);

  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const sayAll = useCallback(async () => {
    const waiting = now.current.scenes.filter((s) => s.narration.trim() && (!s.voice || (voiceIsOld(s, now.current) && s.voice.source === "made")));
    setVoicing(Object.fromEntries(waiting.map((s) => [s.id, true])));
    for (const { id } of waiting) {
      const s = now.current.scenes.find((x) => x.id === id);
      if (!live.current) return;
      if (s?.narration.trim()) {
        try {
          const voice = await api.say(s.narration, now.current.speaker, now.current.speed);
          if (!live.current) return;
          arrive(id, { voice });
        } catch (e) {
          setError((e as Error).message);
          setVoicing({});
          return;
        }
      }
      setVoicing((v) => ({ ...v, [id]: false }));
    }
  }, [arrive]);

  const clips = status.pexels;
  const findAll = useCallback(async (swap = false) => {
    const waiting = now.current.scenes.filter((s) => (swap ? canMove(s) : !s.media && s.keyword.trim()));
    const order = kinds(clips ? now.current.look : "image", swap);
    setFinding(Object.fromEntries(waiting.map((s) => [s.id, true])));
    const used = new Set(now.current.scenes.map((s) => s.media?.credit?.url));
    let failed = "";
    const work = async () => {
      for (let s = waiting.shift(); s && !failed && live.current; s = waiting.shift()) {
        const { id, keyword } = s;
        let done = false;
        try {
          for (const kind of order) {
            const found = await api.search(keyword, kind, now.current.aspect);
            for (const pick of choices(found, sceneSeconds(s), used).slice(0, 3)) {
              used.add(pick.credit.url);
              try {
                const media = await api.take(pick.id);
                if (!live.current) return;
                // A swap can be undone, scene by scene.
                if (swap) patch(id, { media, focus_x: 0.5, focus_y: 0.5 });
                else arrive(id, { media });
                done = true;
                break;
              } catch {
                // That site did not give the file. Try the next result.
              }
            }
            if (done) break;
          }
        } catch (e) {
          failed = (e as Error).message;
        }
        setFinding((v) => ({ ...v, [id]: false }));
      }
    };
    await Promise.all([work(), work()]);
    if (!live.current) return;
    setFinding({});
    if (failed) setError(failed);
  }, [arrive, clips, patch]);

  const filled = useRef(false);
  useEffect(() => {
    if (!fresh || filled.current) return;
    filled.current = true;
    void findAll();
    if (status.voice) void sayAll();
  }, [fresh, findAll, sayAll, status.voice]);

  const { seek } = player;
  const playing = useRef(false);
  playing.current = player.playing;
  const select = useCallback(
    (id: string) => {
      setSelected(id);
      const at = now.current.scenes.findIndex((s) => s.id === id);
      const place = layout(now.current).spans[at];
      // Past the crossfade, so the chosen scene is what shows.
      if (place && !playing.current) seek((place.start + place.overlap) / FPS + 0.02);
      setTab((t) => (t === "script" ? t : "scene"));
    },
    [seek],
  );

  const add = (after: number) => {
    const made: Scene = {
      id: crypto.randomUUID(), narration: "", keyword: "", visual_description: "", image_prompt: "",
      seconds: null, motion: "auto", focus_x: 0.5, focus_y: 0.5, media: null, voice: null,
    };
    edit((p) => ({ ...p, scenes: p.scenes.toSpliced(after + 1, 0, made) }));
    setSelected(made.id);
    setTab("scene");
  };
  const copy = (s: Scene, at: number) => {
    const made = { ...s, id: crypto.randomUUID() };
    edit((p) => ({ ...p, scenes: p.scenes.toSpliced(at + 1, 0, made) }));
    setSelected(made.id);
  };
  const remove = (id: string, at: number) => {
    const next = project.scenes[at + 1] ?? project.scenes[at - 1];
    edit((p) => ({ ...p, scenes: p.scenes.filter((s) => s.id !== id) }));
    setSelected(next?.id ?? "");
  };
  const move = (id: string, to: number) =>
    edit((p) => {
      const s = p.scenes.find((x) => x.id === id);
      return s && to >= 0 && to < p.scenes.length
        ? { ...p, scenes: p.scenes.filter((x) => x.id !== id).toSpliced(to, 0, s) }
        : p;
    });

  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return;
      const target = e.target as HTMLElement;
      const typing = target.matches("input:not([type=range]), textarea, select");
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        send({ type: e.shiftKey ? "redo" : "undo" });
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        send({ type: "redo" });
      } else if (typing || e.ctrlKey || e.metaKey || e.altKey) {
        return;
      } else if (e.key === " " && !target.matches("button, a, label")) {
        e.preventDefault();
        player.toggle();
      } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !target.matches("[type=range]")) {
        e.preventDefault();
        player.seek(player.time() + (e.key === "ArrowLeft" ? -1 : 1));
      }
    };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  }, [player]);

  const noVoice = project.scenes.filter((s) => s.narration.trim() && !s.voice).length;
  const oldVoice = project.scenes.filter((s) => s.voice?.source === "made" && voiceIsOld(s, project)).length;
  const noPicture = project.scenes.filter((s) => !s.media).length;
  const still = clips ? project.scenes.filter(canMove).length : 0;
  const speaking = Object.values(voicing).filter(Boolean).length;
  const looking = Object.values(finding).filter(Boolean).length;

  return (
    <div className="editor" data-tab={tab}>
      <header className="top">
        <button className="quiet" onClick={async () => {
          player.pause();
          try {
            await save();
            onLeave();
          } catch (e) {
            setError(`The last changes are not saved. ${(e as Error).message}`);
          }
        }}>All videos</button>
        <input
          className="title" aria-label="Title" value={project.title} maxLength={200}
          onChange={(e) => edit((p) => ({ ...p, title: e.target.value }), "title")}
        />
        <span className="saving" role="status">
          {saving === "saved" ? "Saved" : saving === "saving" ? "Saving" : "Not saved"}
        </span>
        <button className="quiet undo" disabled={!history.past.length} onClick={() => send({ type: "undo" })}>Undo</button>
        <button className="quiet undo" disabled={!history.future.length} onClick={() => send({ type: "redo" })}>Redo</button>
        <button
          className="dark" disabled={!project.scenes.length}
          onClick={async () => {
            player.pause();
            try {
              await save();
              setOpen("export");
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        >Export</button>
      </header>

      <section className="script" aria-label="Script">
        <ol>
          {project.scenes.map((s, i) => (
            <Row
              key={s.id} scene={s} index={i} current={s.id === scene?.id} finding={!!finding[s.id]}
              voicing={!!voicing[s.id]} old={voiceIsOld(s, project)} select={select} patch={patch}
            />
          ))}
        </ol>
        <button className="add" onClick={() => add(project.scenes.length - 1)}>Add a scene</button>
      </section>

      <Stage project={project} spans={spans} total={total} player={player} />

      <aside className="panel">
        <div className="tabs" role="tablist">
          <button role="tab" className="phone" aria-selected={tab === "script"} onClick={() => setTab("script")}>Script</button>
          <button role="tab" aria-selected={tab === "scene" || tab === "script"} onClick={() => setTab("scene")}>Scene</button>
          <button role="tab" aria-selected={tab === "video"} onClick={() => setTab("video")}>Whole video</button>
          <button role="tab" aria-selected={tab === "publish"} onClick={() => setTab("publish")}>Publish</button>
        </div>
        <div className="panel-body">
          {tab === "publish" ? (
            <Publish project={project} status={status} edit={edit} onError={setError} onKeys={() => setOpen("keys")} />
          ) : tab === "video" ? (
            <VideoPanel
              project={project} status={status} edit={edit} onError={setError} onKeys={() => setOpen("keys")}
              todo={{ noVoice, oldVoice, noPicture, still, speaking, looking }} sayAll={sayAll} findAll={findAll}
            />
          ) : scene ? (
            <ScenePanel
              key={scene.id} scene={scene} index={index} count={project.scenes.length} project={project}
              status={status} speaking={!!voicing[scene.id]}
              patch={(part, tag) => patch(scene.id, part, tag)}
              onAdd={() => add(index)} onCopy={() => copy(scene, index)} onRemove={() => remove(scene.id, index)}
              onMove={(by) => move(scene.id, index + by)} onError={setError} onKeys={() => setOpen("keys")}
              quiet={player.pause}
            />
          ) : (
            <p className="hint">There are no scenes. Add one to begin.</p>
          )}
        </div>
      </aside>

      <Timeline
        project={project} spans={spans} total={total} player={player} selected={scene?.id ?? ""}
        onSelect={select} onMove={move}
        onLength={(id, seconds) => patch(id, { seconds }, "length")}
      />

      {open === "export" && <Export id={saved.id} project={project} left={{ noVoice, oldVoice, noPicture }} onClose={() => setOpen("")} />}
      {open === "keys" && <Keys status={status} onStatus={onStatus} onClose={() => setOpen("")} />}
      {error && <Notice text={error} onClose={() => setError("")} />}
    </div>
  );
}
