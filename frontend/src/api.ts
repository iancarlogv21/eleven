import type {
  Aspect, Details, Exported, Found, Job, Media, Music, Plan, Project, ProjectCard, SavedProject, Status, Voice,
} from "./types";

export function explain(status: number, body: unknown): string {
  const detail = (body as { detail?: unknown } | null)?.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail) && detail.length) {
    return detail.map((d) => (d as { msg?: string }).msg ?? "Something is not valid.").join(" ");
  }
  return status === 502 || status === 504
    ? "The app's server is not running. Open it again, then retry."
    : "That did not work. Try again.";
}

async function call<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const form = body instanceof FormData;
  let reply: Response;
  try {
    reply = await fetch(`/api${path}`, {
      method,
      signal,
      headers: body && !form ? { "Content-Type": "application/json" } : undefined,
      body: form ? body : body ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error("The app's server is not running. Open it again, then retry.");
  }
  if (reply.status === 204) return undefined as T;
  const data: unknown = await reply.json().catch(() => null);
  if (!reply.ok) throw new Error(explain(reply.status, data));
  return data as T;
}

function form(file: Blob, name: string, text?: string): FormData {
  const data = new FormData();
  data.append("file", file, name);
  if (text !== undefined) data.append("text", text);
  return data;
}

export const api = {
  status: () => call<Status>("GET", "/status"),
  keys: (keys: { google?: string; pexels?: string }) => call<Status>("PUT", "/keys", keys),
  projects: () => call<ProjectCard[]>("GET", "/projects"),
  project: (id: string) => call<SavedProject>("GET", `/projects/${id}`),
  create: (project: Project) => call<SavedProject>("POST", "/projects", project),
  save: (id: string, project: Project) => call<SavedProject>("PUT", `/projects/${id}`, project),
  remove: (id: string) => call<void>("DELETE", `/projects/${id}`),
  plan: (script: string) => call<Plan>("POST", "/scenes", { script }),
  draft: (topic: string, seconds: number) => call<{ script: string }>("POST", "/script", { topic, seconds }),
  details: (project: Project) => call<Details>("POST", "/details", project),
  search: (q: string, kind: string, aspect: Aspect, signal?: AbortSignal) =>
    call<Found[]>("GET", `/media?${new URLSearchParams({ q, kind, aspect })}`, undefined, signal),
  take: (id: string) => call<Media>("POST", "/media", { id }),
  upload: (file: File) => call<Media>("POST", "/media/upload", form(file, file.name)),
  music: (file: File) => call<Music>("POST", "/music", form(file, file.name)),
  say: (text: string, speaker: string, speed: number) =>
    call<Voice>("POST", "/voice", { text, speaker, speed }),
  record: (sound: Blob, text: string) => call<Voice>("POST", "/voice/recording", form(sound, "voice", text)),
  exports: (id: string) =>
    call<{ exports: Exported[]; active: Job | null }>("GET", `/projects/${id}/exports`),
  render: (id: string) => call<Job>("POST", `/projects/${id}/exports`),
  job: (id: string) => call<Job>("GET", `/jobs/${id}`),
  stop: (id: string) => call<Job>("DELETE", `/jobs/${id}`),
  removeExport: (id: string) => call<void>("DELETE", `/exports/${id}`),
};
