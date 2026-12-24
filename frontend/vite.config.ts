import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const backend = "http://127.0.0.1:5197";

export default defineConfig({
  plugins: [react()],
  server: { port: 5198, proxy: { "/api": backend, "/files": backend } },
});
