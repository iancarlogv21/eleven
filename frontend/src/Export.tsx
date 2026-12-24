import { useEffect, useState } from "react";
import { api } from "./api";
import { clock, credits, layout, FPS } from "./timing";
import type { Exported, Job, Project } from "./types";
import { Dialog } from "./ui";

export default function Export({ id, project, left, onClose }: {
  id: string; project: Project; left: { noVoice: number; oldVoice: number; noPicture: number }; onClose: () => void;
}) {
  const [job, setJob] = useState<Job | null>(null);
  const [all, setAll] = useState<Exported[] | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const rendering = job?.status === "rendering";

  useEffect(() => {
    api.exports(id).then(
      (r) => {
        setAll(r.exports);
        setJob((j) => j ?? r.active);
      },
      (e: Error) => setError(e.message),
    );
  }, [id]);

  const jobId = job?.id;
  useEffect(() => {
    if (!jobId || !rendering) return;
    let timer = 0;
    let live = true;
    const ask = async () => {
      try {
        const next = await api.job(jobId);
        if (!live) return;
        setJob(next);
        if (next.export) setAll((list) => [next.export!, ...(list ?? []).filter((e) => e.id !== next.export!.id)]);
        if (next.error) setError(next.error);
        if (next.status !== "rendering") return;
      } catch (e) {
        if (!live) return;
        setError((e as Error).message);
        setJob(null);
        return;
      }
      timer = window.setTimeout(ask, 500);
    };
    timer = window.setTimeout(ask, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [jobId, rendering]);

  const start = async () => {
    setError("");
    try {
      setJob(await api.render(id));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const missing = [
    left.noPicture && `${left.noPicture} without a picture`,
    left.noVoice && `${left.noVoice} without a voice`,
    left.oldVoice && `${left.oldVoice} with an old voice`,
  ].filter(Boolean);
  const newest = all?.[0];
  const cover = project.scenes.find((s) => s.media)?.media?.thumb;
  const names = credits(project);
  return (
    <Dialog title="Export" onClose={onClose} wide>
      {rendering ? (
        <div className="working">
          <p role="status">{job.message}</p>
          <progress max={100} value={job.progress} aria-label="Export progress" />
          <div className="row">
            <span className="grow">{job.progress}%</span>
            <button onClick={() => api.stop(job.id).catch((e: Error) => setError(e.message))}>Stop</button>
          </div>
        </div>
      ) : (
        <div className="ready">
          <p>
            {project.aspect === "9:16" ? "Tall, 1080 by 1920" : "Wide, 1920 by 1080"}, {clock(layout(project).total / FPS)} long.
            {missing.length > 0 && ` Scenes to check: ${missing.join(", ")}.`}
          </p>
          <button className="dark" onClick={start}>{newest ? "Export again" : "Export the video"}</button>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}

      {newest && !rendering && (
        <video
          key={newest.id} className={newest.aspect === "9:16" ? "result tall" : "result"} controls preload="metadata"
          poster={cover && `/files/media/${cover}`}
          src={`/files/exports/${newest.id}.mp4`}
        />
      )}
      {all && all.length > 0 && (
        <ul className="files">
          {all.map((e) => (
            <li key={e.id}>
              <span className="grow">
                {new Date(e.created_at * 1000).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}, {clock(e.seconds)}, {e.aspect === "9:16" ? "tall" : "wide"}, {(e.bytes / 1e6).toFixed(1)} MB
              </span>
              <a className="button" href={`/api/exports/${e.id}/download?title=${encodeURIComponent(project.title)}`}>Download</a>
              <button
                onClick={() => api.removeExport(e.id).then(
                  () => setAll((list) => list!.filter((x) => x.id !== e.id)), (x: Error) => setError(x.message),
                )}
              >Delete</button>
            </li>
          ))}
        </ul>
      )}
      <section className="extras">
        <a className="button" href={`/api/projects/${id}/captions.srt`} download>Download captions, SRT</a>
        {names && (
          <>
            <button
              onClick={() => navigator.clipboard.writeText(names).then(() => setCopied(true), () => setError("The browser did not allow copying."))}
            >{copied ? "Copied" : "Copy picture credits"}</button>
            <p className="hint">Paste the credits in the video's description. Photos marked CC BY need them.</p>
          </>
        )}
      </section>
    </Dialog>
  );
}
