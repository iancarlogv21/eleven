import type { Found, Look, Scene } from "./types";

/** Results to try for a scene: clips that last the whole scene first, then the longest. */
export function choices(found: Found[], seconds: number, used: Set<string | undefined>): Found[] {
  const free = found.filter((f) => !used.has(f.credit.url));
  const short = (f: Found) => f.kind === "video" && f.seconds < seconds;
  return [...free.filter((f) => !short(f)), ...free.filter(short).sort((a, b) => b.seconds - a.seconds)];
}

/** Photos that came from a search. Your own files are never replaced. */
export const canMove = (scene: Scene) => scene.media?.kind === "image" && !!scene.media.credit && !!scene.keyword.trim();

/** What to look for, in order. */
export const kinds = (look: Look, swap: boolean): Look[] => (swap ? ["video"] : look === "video" ? ["video", "image"] : ["image"]);
