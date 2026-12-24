import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { chapterProblem, chapterTimes, drawThumbnail, fullDescription, thumbnailOf } from "./upload";
import { FPS, PIXELS, SHAPE, clock, layout } from "./timing";
import type { Details, Project, Scene, Status, Thumbnail } from "./types";
import { Choice } from "./ui";

type Picture = { source: CanvasImageSource; width: number; height: number };

function load(scene: Scene): Promise<Picture | null> {
  const media = scene.media;
  if (!media) return Promise.resolve(null);
  return new Promise((done, fail) => {
    if (media.kind === "image") {
      const image = new Image();
      image.onload = () => done({ source: image, width: image.naturalWidth, height: image.naturalHeight });
      image.onerror = () => fail(new Error("That picture could not be loaded."));
      image.src = `/files/media/${media.file}`;
      return;
    }
    const video = document.createElement("video");
    video.muted = true;
    video.onloadedmetadata = () => (video.currentTime = Math.min(1, video.duration / 2));
    video.onseeked = () => done({ source: video, width: video.videoWidth, height: video.videoHeight });
    video.onerror = () => fail(new Error("That clip could not be loaded."));
    video.src = `/files/media/${media.file}`;
  });
}

function Copy({ text, children }: { text: string; children: string }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(false), 1600);
    return () => clearTimeout(timer);
  }, [done]);
  return (
    <button disabled={!text} onClick={() => navigator.clipboard.writeText(text).then(() => setDone(true), () => {})}>
      {done ? "Copied" : children}
    </button>
  );
}

export default function Publish({ project, status, edit, onError, onKeys }: {
  project: Project; status: Status;
  edit: (make: (p: Project) => Project, tag?: string) => void;
  onError: (text: string) => void; onKeys: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [picture, setPicture] = useState<{ id: string; is: Picture | null } | null>(null);
  const [fonts, setFonts] = useState(false);
  const [busy, setBusy] = useState(false);
  const look = thumbnailOf(project);
  const scene = project.scenes.find((s) => s.id === look.scene);
  const file = scene?.media?.file ?? "";
  const [width, height] = PIXELS[project.aspect].map((n) => (project.aspect === "16:9" ? n / 1.5 : n));
  const change = (part: Partial<Thumbnail>, tag?: string) =>
    edit((p) => ({ ...p, thumbnail: { ...thumbnailOf(p), ...part } }), tag);

  useEffect(() => {
    void Promise.all([document.fonts.load('40px "Caption Bold"'), document.fonts.load('40px "Caption Clean"')])
      .finally(() => setFonts(true));
  }, []);
  useEffect(() => {
    let live = true;
    if (!scene) {
      setPicture({ id: "", is: null });
      return;
    }
    load(scene).then((is) => live && setPicture({ id: file, is }), (e: Error) => live && onError(e.message));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);
  useEffect(() => {
    const pen = canvas.current?.getContext("2d");
    if (!pen || !fonts || !picture) return;
    drawThumbnail(pen, look, [width, height], picture.is && { ...picture.is, x: scene?.focus_x ?? 0.5, y: scene?.focus_y ?? 0.5 });
  });

  const save = () =>
    canvas.current!.toBlob(
      (blob) => {
        if (!blob) return onError("The thumbnail could not be saved. Try again.");
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = `${project.title.replace(/[^\p{L}\p{N} -]/gu, "").trim() || "video"} thumbnail.jpg`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 5000);
      },
      "image/jpeg",
      0.9,
    );

  const details = project.details;
  const set = (part: Partial<Details>, tag: string) =>
    edit((p) => (p.details ? { ...p, details: { ...p.details, ...part } } : p), tag);
  const write = async () => {
    setBusy(true);
    try {
      const made = await api.details(project);
      edit((p) => ({ ...p, details: made }));
    } catch (e) {
      onError((e as Error).message);
    }
    setBusy(false);
  };
  const seconds = layout(project).total / FPS;
  const chapters = chapterTimes(project);
  const problem = chapterProblem(chapters, seconds);
  const whole = fullDescription(project);
  const pictures = project.scenes.filter((s) => s.media);

  return (
    <>
      <section>
        <h2>Thumbnail</h2>
        <canvas ref={canvas} className={`thumbnail ${SHAPE[project.aspect]}`} width={width} height={height} role="img" aria-label={`Thumbnail: ${look.text}`} />
        <label className="field">
          <span className="label">Words</span>
          <textarea rows={2} maxLength={200} value={look.text} onChange={(e) => change({ text: e.target.value }, "thumbtext")} />
        </label>
        {pictures.length > 1 && (
          <div className="field">
            <span className="label">Picture</span>
            <div className="film-pick">
              {pictures.map((s) => (
                <button
                  key={s.id} aria-label={`Use the picture of scene ${project.scenes.indexOf(s) + 1}`}
                  aria-pressed={s.id === look.scene} onClick={() => change({ scene: s.id })}
                >
                  <img src={`/files/media/${s.media!.thumb}`} alt="" loading="lazy" />
                </button>
              ))}
            </div>
          </div>
        )}
        <Choice
          label="Style" value={look.style} onChange={(style) => change({ style })}
          options={[{ value: "bold", label: "Outlined" }, { value: "band", label: "Banner" }, { value: "clean", label: "Clean" }]}
        />
        <Choice
          label="Place" value={look.place} onChange={(place) => change({ place })}
          options={[{ value: "left", label: "Left" }, { value: "center", label: "Center" }, { value: "bottom", label: "Bottom" }]}
        />
        <button className="dark" disabled={!fonts || !picture} onClick={save}>Save the thumbnail</button>
      </section>
      <section>
        <h2>Title and description</h2>
        {!status.gemini && (
          <p className="hint">Without a Gemini key, these are only a start taken from your script. <button className="link" onClick={onKeys}>Add a key</button></p>
        )}
        <button className={details ? undefined : "dark"} disabled={busy || !project.scenes.length} onClick={write}>
          {busy ? "Writing" : details ? "Write them again" : "Write them from the script"}
        </button>
        {details && (
          <>
            <label className="field">
              <span className="label">Title, {details.title.length} of 100</span>
              <textarea rows={2} maxLength={100} value={details.title} onChange={(e) => set({ title: e.target.value }, "dtitle")} />
            </label>
            <label className="field">
              <span className="label">Description</span>
              <textarea rows={5} value={details.description} onChange={(e) => set({ description: e.target.value }, "ddesc")} />
            </label>
            <div className="field">
              <span className="label">Chapters</span>
              {chapters.length ? chapters.map((c) => (
                <label className="chapter" key={c.scene}>
                  <span>{clock(c.at)}</span>
                  <input
                    aria-label={`Chapter at ${clock(c.at)}`} value={c.title} maxLength={200}
                    onChange={(e) => set({
                      chapters: details.chapters.map((x) => (x.scene === c.scene ? { ...x, title: e.target.value } : x)),
                    }, `chapter${c.scene}`)}
                  />
                </label>
              )) : <p className="hint">This video is too short for chapters. YouTube needs three of 10 seconds or more.</p>}
              {problem && <p className="hint">{problem}</p>}
            </div>
            <label className="field">
              <span className="label">Tags, separated by commas</span>
              <textarea
                rows={3} key={details.tags.join()} defaultValue={details.tags.join(", ")}
                onBlur={(e) => {
                  const tags = [...new Set(e.target.value.split(",").map((t) => t.trim()).filter(Boolean))];
                  if (tags.join() !== details.tags.join()) set({ tags }, "dtags");
                }}
              />
            </label>
            {new TextEncoder().encode(whole).length > 5000 && <p className="error">This is over 5,000 characters, the most YouTube takes.</p>}
            <div className="row">
              <Copy text={details.title}>Copy title</Copy>
              <Copy text={whole}>Copy description</Copy>
              <Copy text={details.tags.join(", ")}>Copy tags</Copy>
            </div>
            <p className="hint">The description is copied with the chapters and the picture credits.</p>
          </>
        )}
      </section>
    </>
  );
}
