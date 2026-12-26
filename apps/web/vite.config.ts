import { defineConfig } from "vite";

// Static build: the whole pipeline runs in the browser, no server needed.
export default defineConfig({
  root: import.meta.dirname,
  build: { outDir: "dist", emptyOutDir: true },
});
