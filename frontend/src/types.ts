export type Aspect = "16:9" | "9:16" | "1:1";
export type Motion = "auto" | "zoom_in" | "zoom_out" | "pan_left" | "pan_right" | "still";
export type Look = "image" | "video";
export type CaptionStyle = "none" | "clean" | "box" | "bold";

export type Credit = { author: string; source: string; url: string; license: string };

export type Media = {
  id: string;
  kind: "image" | "video";
  file: string;
  thumb: string;
  width: number;
  height: number;
  credit: Credit | null;
};

export type Word = { text: string; start: number; end: number };

export type Voice = {
  id: string;
  source: "made" | "recorded";
  text: string;
  speaker: string;
  speed: number;
  seconds: number;
  words: Word[];
};

export type Scene = {
  id: string;
  narration: string;
  keyword: string;
  visual_description: string;
  image_prompt: string;
  seconds: number | null;
  motion: Motion;
  focus_x: number;
  focus_y: number;
  media: Media | null;
  voice: Voice | null;
};

export type Music = { id: string; name: string; seconds: number; volume: number };

export type Thumbnail = {
  scene: string;
  text: string;
  style: "bold" | "clean" | "band";
  place: "left" | "center" | "bottom";
};
export type Details = {
  title: string;
  description: string;
  tags: string[];
  chapters: { scene: string; title: string }[];
};

export type Project = {
  title: string;
  script: string;
  aspect: Aspect;
  transition: "fade" | "cut";
  look: Look;
  captions: CaptionStyle;
  caption_place: "bottom" | "middle";
  speaker: string;
  speed: number;
  music: Music | null;
  scenes: Scene[];
  thumbnail: Thumbnail | null;
  details: Details | null;
};

export type SavedProject = Project & { id: string; created_at: number; updated_at: number };

export type ProjectCard = {
  id: string;
  title: string;
  aspect: Aspect;
  updated_at: number;
  scenes: number;
  thumbs: string[];
  seconds: number;
};

export type Found = { id: string; kind: "image" | "video"; seconds: number; thumb: string; alt: string; credit: Credit };
export type Speaker = { id: string; name: string; about: string };
export type Status = { gemini: boolean; pexels: boolean; voice: boolean; speakers: Speaker[] };
export type Plan = {
  title: string;
  by: "gemini" | "local";
  scenes: Pick<Scene, "narration" | "keyword" | "visual_description" | "image_prompt">[];
};
export type Exported = {
  id: string;
  aspect: Aspect;
  seconds: number;
  bytes: number;
  created_at: number;
};
export type Job = {
  id: string;
  status: "rendering" | "completed" | "failed" | "cancelled";
  progress: number;
  message: string;
  error: string | null;
  export: Exported | null;
};
