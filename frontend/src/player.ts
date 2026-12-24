import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FPS, LEAD, type Span } from "./timing";
import type { Project } from "./types";

let context: AudioContext | null = null;
const sounds = new Map<string, Promise<AudioBuffer>>();
const shapes = new Map<string, Promise<Float32Array>>();
const audio = () => (context ??= new AudioContext());
const AHEAD = 15;
const KEEP = 24;
export const PEAKS = 60;

function loadVoice(id: string): Promise<AudioBuffer> {
  let sound = sounds.get(id);
  if (!sound) {
    sound = fetch(`/files/voice/${id}.wav`)
      .then((r) => {
        if (!r.ok) throw new Error("missing voice");
        return r.arrayBuffer();
      })
      .then((data) => new OfflineAudioContext(1, 1, 24000).decodeAudioData(data));
    sound.catch(() => sounds.delete(id));
  }
  // The least used go first, so a long video does not fill the memory.
  sounds.delete(id);
  sounds.set(id, sound);
  if (sounds.size > KEEP) sounds.delete(sounds.keys().next().value!);
  return sound;
}

/** The loudest point in each 1/60 second. */
export function loadShape(id: string): Promise<Float32Array> {
  let shape = shapes.get(id);
  if (!shape) {
    shape = loadVoice(id).then((sound) => {
      const data = sound.getChannelData(0);
      const size = sound.sampleRate / PEAKS;
      return Float32Array.from({ length: Math.ceil(data.length / size) }, (_, n) => {
        let top = 0;
        for (let i = Math.floor(n * size); i < Math.min(data.length, (n + 1) * size); i += 4) top = Math.max(top, Math.abs(data[i]));
        return top;
      });
    });
    shape.catch(() => shapes.delete(id));
    shapes.set(id, shape);
  }
  return shape;
}

export type Player = {
  playing: boolean;
  time: () => number;
  seek: (seconds: number) => void;
  toggle: () => void;
  pause: () => void;
  watch: (draw: (seconds: number, playing: boolean) => void) => () => void;
};

/** One clock for the picture, the captions, the playhead and the sound. */
export function usePlayer(project: Project, spans: Span[], total: number): Player {
  const seconds = total / FPS;
  const [playing, setPlaying] = useState(false);
  const at = useRef(0);
  const watchers = useRef(new Set<(s: number, p: boolean) => void>());
  const live = useRef({ project, spans, seconds, playing });
  live.current = { project, spans, seconds, playing };

  const tell = useCallback(() => {
    for (const draw of watchers.current) draw(at.current, live.current.playing);
  }, []);

  useEffect(() => {
    if (at.current > seconds) at.current = Math.max(0, seconds);
    tell();
  });

  // Anything that moves a sound restarts the sound from where the clock is.
  const plan = useMemo(
    () => JSON.stringify([spans.map((s) => s.start), project.scenes.map((s) => s.voice?.id), project.music]),
    [spans, project.scenes, project.music],
  );
  const [jump, setJump] = useState(0);

  useEffect(() => {
    if (!playing) return;
    const ctx = audio();
    let stopped = false;
    let frame = 0;
    const nodes: AudioBufferSourceNode[] = [];
    let music: HTMLAudioElement | null = null;
    const { project: now, spans: places, seconds: end } = live.current;

    const begins = now.scenes.map((_, i) => places[i].start / FPS + LEAD);
    const has = (i: number, from: number, to: number) => {
      const voice = now.scenes[i].voice;
      return voice && begins[i] < to && begins[i] + voice.seconds > from;
    };

    void (async () => {
      await ctx.resume();
      const from = at.current;
      await Promise.all(now.scenes.map((s, i) => (has(i, from, from + 2) ? loadVoice(s.voice!.id).catch(() => null) : null)));
      if (stopped) return;
      const zero = ctx.currentTime + 0.05;
      const gain = ctx.createGain();
      gain.connect(ctx.destination);
      if (now.music) {
        music = new Audio(`/files/media/${now.music.id}.mp3`);
        music.loop = true;
        music.currentTime = from % now.music.seconds;
        ctx.createMediaElementSource(music).connect(gain);
        gain.gain.value = now.music.volume;
        void music.play().catch(() => {});
      }
      const put = async (i: number) => {
        const buffer = await loadVoice(now.scenes[i].voice!.id).catch(() => null);
        if (!buffer || stopped) return;
        const when = zero + begins[i] - from;
        const late = Math.max(0, ctx.currentTime - when, from - begins[i]);
        if (late >= buffer.duration) return;
        const node = ctx.createBufferSource();
        node.buffer = buffer;
        node.connect(ctx.destination);
        node.start(when + late, late);
        nodes.push(node);
        if (now.music) {
          gain.gain.setTargetAtTime(now.music.volume * 0.35, when + late, 0.08);
          gain.gain.setTargetAtTime(now.music.volume, when + buffer.duration, 0.4);
        }
      };
      let next = 0;
      const step = () => {
        at.current = Math.min(end, from + Math.max(0, ctx.currentTime - zero));
        if (at.current >= end) {
          at.current = 0;
          setPlaying(false);
          return;
        }
        for (; next < begins.length && begins[next] < at.current + AHEAD; next++) {
          if (has(next, from, Infinity)) void put(next);
        }
        tell();
        frame = requestAnimationFrame(step);
      };
      step();
    })();

    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      nodes.forEach((n) => n.stop());
      music?.pause();
    };
  }, [playing, plan, jump, tell]);

  const seek = useCallback(
    (to: number) => {
      at.current = Math.max(0, Math.min(live.current.seconds, to));
      tell();
      if (live.current.playing) setJump((n) => n + 1);
    },
    [tell],
  );

  return useMemo(
    () => ({
      playing,
      time: () => at.current,
      seek,
      toggle: () => {
        if (!live.current.playing && at.current >= live.current.seconds - 0.05) at.current = 0;
        setPlaying((p) => !p && live.current.seconds > 0);
      },
      pause: () => setPlaying(false),
      watch: (draw: (s: number, p: boolean) => void) => {
        watchers.current.add(draw);
        draw(at.current, live.current.playing);
        return () => void watchers.current.delete(draw);
      },
    }),
    [playing, seek],
  );
}
