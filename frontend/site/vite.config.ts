import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { FPS, LEAD, layout } from "../src/timing.ts";
import type { Project } from "../src/types.ts";
import sample from "./sample.json" with { type: "json" };

const safe = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;");

/** Writes the sample script into the page, each word with the second it is said. */
function script(): Plugin {
  const project = sample as unknown as Project;
  const { spans } = layout(project);
  const html = project.scenes
    .map((scene, i) => {
      const begin = spans[i].start / FPS + LEAD;
      const words = scene.voice!.words.map((w) => `<span data-at="${(begin + w.start).toFixed(2)}">${safe(w.text)}</span>`);
      return `<p>${words.join(" ")}</p>`;
    })
    .join("\n");
  return { name: "sample-script", transformIndexHtml: (page) => page.replace("<!-- script -->", html) };
}

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [react(), script()],
  build: { outDir: "../dist-site", emptyOutDir: true },
  server: { port: 5199 },
  preview: { port: 5199 },
});
