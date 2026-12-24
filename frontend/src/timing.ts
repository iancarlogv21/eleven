// Same rules as backend/app/timeline.py. Both are tested against shared/timeline.json.
import type { Project, Scene, Word } from "./types";

export const FPS = 30;
export const LEAD = 0.4;
export const TAIL = 0.5;
const FADE_FRAMES = 15;
const MOTIONS = ["zoom_in", "pan_right", "zoom_out", "pan_left"] as const;
const LINE_LENGTH = {
  clean: { "16:9": 44, "9:16": 24, "1:1": 30 },
  box: { "16:9": 44, "9:16": 24, "1:1": 30 },
  bold: { "16:9": 18, "9:16": 14, "1:1": 16 },
};

export const SHAPE = { "16:9": "wide", "9:16": "tall", "1:1": "square" };
export const PIXELS = { "16:9": [1920, 1080], "9:16": [1080, 1920], "1:1": [1080, 1080] };

export type Span = { start: number; frames: number; overlap: number };
export type Line = { start: number; end: number; words: Word[] };

const split = (text: string) => text.split(/\s+/).filter(Boolean);

/** The least time a scene needs for its voice, or for reading it. */
export function neededSeconds(scene: Scene): number {
  if (scene.voice) return LEAD + scene.voice.seconds + TAIL;
  return Math.max(3, split(scene.narration).length / 2.5 + LEAD + TAIL);
}

export function sceneSeconds(scene: Scene): number {
  if (scene.voice) return Math.max(neededSeconds(scene), scene.seconds ?? 0);
  return scene.seconds ?? neededSeconds(scene);
}

export function motionOf(scene: Scene, index: number) {
  return scene.motion === "auto" ? MOTIONS[index % MOTIONS.length] : scene.motion;
}

export function layout(project: Pick<Project, "scenes" | "transition">): { spans: Span[]; total: number } {
  const spans: Span[] = [];
  let end = 0;
  for (const scene of project.scenes) {
    const frames = Math.floor(sceneSeconds(scene) * FPS + 0.5);
    const before = spans.at(-1);
    const overlap =
      before && project.transition === "fade"
        ? Math.min(FADE_FRAMES, Math.floor(before.frames / 2), Math.floor(frames / 2))
        : 0;
    spans.push({ start: end - overlap, frames, overlap });
    end = end - overlap + frames;
  }
  return { spans, total: end };
}

export function spread(text: string, seconds: number): Word[] {
  const words = split(text);
  const total = words.reduce((sum, w) => sum + w.length + 1, 0);
  let at = 0;
  return words.map((word) => {
    const start = at;
    at += (seconds * (word.length + 1)) / total;
    return { text: word, start, end: at };
  });
}

export function captionLines(project: Project): Line[] {
  if (project.captions === "none") return [];
  const limit = LINE_LENGTH[project.captions][project.aspect];
  const { spans } = layout(project);
  return project.scenes.flatMap((scene, i) => {
    const begin = spans[i].start / FPS + LEAD;
    const words = scene.voice
      ? scene.voice.words.length
        ? scene.voice.words
        : spread(scene.voice.text, scene.voice.seconds)
      : spread(scene.narration, spans[i].frames / FPS - LEAD - TAIL);
    const groups: Word[][] = [];
    for (const word of words) {
      const last = groups.at(-1);
      if (last) {
        const length = last.map((w) => w.text).join(" ").length;
        const tail = last[last.length - 1].text;
        const stop = /[.!?]$/.test(tail) || (/[,;:]$/.test(tail) && length >= limit / 2);
        if (!stop && length + 1 + word.text.length <= limit) {
          last.push(word);
          continue;
        }
      }
      groups.push([word]);
    }
    return groups.map((group, g) => {
      const done = group[group.length - 1].end;
      const next = groups[g + 1]?.[0].start;
      const end = next !== undefined && next - done < 0.4 ? next : done + 0.3;
      return {
        start: begin + group[0].start,
        end: begin + end,
        words: group.map((w) => ({ text: w.text, start: begin + w.start, end: begin + w.end })),
      };
    });
  });
}

export function clock(seconds: number, tenths = false): string {
  const whole = Math.max(0, tenths ? Math.floor(seconds * 10) / 10 : Math.round(seconds));
  const s = whole % 60;
  return `${Math.floor(whole / 60)}:${tenths ? s.toFixed(1).padStart(4, "0") : String(s).padStart(2, "0")}`;
}

/** The voice says something other than what is written now, or in another voice. */
export function voiceIsOld(scene: Scene, project: Pick<Project, "speaker" | "speed">): boolean {
  if (!scene.voice) return false;
  if (scene.voice.text !== split(scene.narration).join(" ")) return true;
  return (
    scene.voice.source === "made" &&
    (scene.voice.speaker !== project.speaker || scene.voice.speed !== project.speed)
  );
}

export function credits(project: Project): string {
  const seen = new Set<string>();
  for (const { media } of project.scenes) {
    if (media?.credit) {
      const { author, source, license, url } = media.credit;
      seen.add(`${author}, ${license === source ? source : `${source}, ${license}`}: ${url}`);
    }
  }
  return seen.size ? `Pictures\n${[...seen].join("\n")}` : "";
}
