import { FPS, clock, credits, layout } from "./timing.ts";
import type { Project, Thumbnail } from "./types";

export type Chapter = { scene: string; title: string; at: number };

/** Chapters at their current times. Scenes may have moved or gone since they were named. */
export function chapterTimes(project: Project): Chapter[] {
  const { spans } = layout(project);
  const out = (project.details?.chapters ?? [])
    .map((c) => ({ ...c, index: project.scenes.findIndex((s) => s.id === c.scene) }))
    .filter((c) => c.index >= 0)
    .sort((a, b) => a.index - b.index)
    .map(({ scene, title, index }) => ({ scene, title, at: Math.floor(spans[index].start / FPS) }));
  if (out[0]) out[0].at = 0;
  return out;
}

/** Why YouTube would not show the chapters, if it would not. */
export function chapterProblem(chapters: Chapter[], seconds: number): string {
  if (!chapters.length) return "";
  if (chapters.length < 3) return "YouTube needs at least three chapters.";
  const short = chapters.find((c, i) => (chapters[i + 1]?.at ?? seconds) - c.at < 10);
  return short ? `"${short.title}" is under 10 seconds, so YouTube will not show the chapters.` : "";
}

const stamp = (at: number, long: boolean) =>
  long ? `${Math.floor(at / 3600)}:${clock(at % 3600).padStart(5, "0")}` : clock(at);

export function fullDescription(project: Project): string {
  const { total } = layout(project);
  const long = total / FPS >= 3600;
  const chapters = chapterTimes(project)
    .filter((c) => c.title.trim())
    .map((c) => `${stamp(c.at, long)} ${c.title.trim()}`);
  return [project.details?.description.trim(), chapters.join("\n"), credits(project)].filter(Boolean).join("\n\n");
}

/** The largest size at which the words fit the box, and how they break. */
export function fitText(
  text: string, width: number, height: number, line: number, largest: number,
  measure: (text: string, size: number) => number,
): { size: number; lines: string[] } {
  const words = text.split(/\s+/).filter(Boolean);
  for (let size = largest; ; size -= 4) {
    const lines: string[] = [];
    for (const word of words) {
      const last = lines.at(-1);
      if (last !== undefined && measure(`${last} ${word}`, size) <= width) lines[lines.length - 1] = `${last} ${word}`;
      else lines.push(word);
    }
    const fits = lines.length * size * line <= height && lines.every((l) => measure(l, size) <= width);
    if (fits || size <= 24) return { size, lines };
  }
}

export function thumbnailOf(project: Project): Thumbnail {
  const wanted = project.thumbnail;
  const scene = project.scenes.find((s) => s.id === wanted?.scene && s.media) ?? project.scenes.find((s) => s.media);
  return {
    text: wanted?.text ?? project.title.split(/\s+/).slice(0, 6).join(" "),
    style: wanted?.style ?? "bold",
    place: wanted?.place ?? "left",
    scene: scene?.id ?? "",
  };
}

const FONT = { bold: '"Caption Bold"', clean: '"Caption Clean"', band: '"Caption Bold"' };

export function drawThumbnail(
  pen: CanvasRenderingContext2D, look: Thumbnail, [W, H]: number[],
  picture: { source: CanvasImageSource; width: number; height: number; x: number; y: number } | null,
): void {
  pen.save();
  pen.fillStyle = "#17191d";
  pen.fillRect(0, 0, W, H);
  if (picture) {
    const scale = Math.max(W / picture.width, H / picture.height);
    const w = W / scale;
    const h = H / scale;
    pen.imageSmoothingQuality = "high";
    pen.drawImage(picture.source, (picture.width - w) * picture.x, (picture.height - h) * picture.y, w, h, 0, 0, W, H);
  }
  const text = look.style === "clean" ? look.text.trim() : look.text.trim().toUpperCase();
  if (!text) {
    pen.restore();
    return;
  }
  const font = (size: number) => `${size}px ${FONT[look.style]}`;
  const measure = (t: string, size: number) => {
    pen.font = font(size);
    return pen.measureText(t).width;
  };
  const line = look.style === "clean" ? 1.12 : 1.16;
  const box = look.place === "bottom"
    ? { w: W * (W > H ? 0.78 : 0.88), h: H * (W > H ? 0.35 : 0.3) }
    : { w: W * (look.place === "left" && W > H ? 0.54 : 0.88), h: H * 0.8 };
  const { size, lines } = fitText(text, box.w, box.h, line, W * (look.place === "bottom" || look.style === "clean" ? 0.125 : 0.17), measure);
  const tall = lines.length * size * line;
  const left = look.place === "center" ? W / 2 : W * 0.045;
  const top = look.place === "bottom" ? H * (H > W ? 0.82 : 0.93) - tall : (H - tall) / 2;

  if (look.style === "clean") {
    const shade = look.place === "left" ? pen.createLinearGradient(0, 0, W * (W > H ? 0.7 : 1.3), 0) : pen.createLinearGradient(0, H, 0, look.place === "bottom" ? H * 0.35 : 0);
    shade.addColorStop(0, "#000000d9");
    shade.addColorStop(1, look.place === "center" ? "#00000080" : "#00000000");
    pen.fillStyle = shade;
    pen.fillRect(0, 0, W, H);
  }
  pen.font = font(size);
  pen.textAlign = look.place === "center" ? "center" : "left";
  pen.textBaseline = "alphabetic";
  pen.lineJoin = "round";
  lines.forEach((words, i) => {
    const y = top + i * size * line;
    const base = y + size * (look.style === "clean" ? 0.92 : 1.02);
    if (look.style === "band") {
      const wide = pen.measureText(words).width + size * 0.32;
      pen.fillStyle = "#ffd84a";
      pen.fillRect(look.place === "center" ? left - wide / 2 : left - size * 0.16, y, wide, size * line + 1);
      pen.fillStyle = "#17191d";
    } else {
      if (look.style === "bold") {
        pen.lineWidth = size * 0.13;
        pen.strokeStyle = "#000";
        pen.strokeText(words, left, base);
      }
      pen.fillStyle = "#fff";
    }
    pen.fillText(words, left, base);
  });
  pen.restore();
}
