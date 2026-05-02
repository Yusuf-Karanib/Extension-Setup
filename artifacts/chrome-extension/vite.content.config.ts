import { defineConfig } from "vite";
import path from "path";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
    },
  },
  root: path.resolve(import.meta.dirname),
  build: {
    lib: {
      entry: path.resolve(import.meta.dirname, "src/content.ts"),
      formats: ["iife"],
      name: "ContentScript",
    },
    rollupOptions: {
      output: {
        entryFileNames: "content.js",
      },
    },
    outDir: path.resolve(import.meta.dirname, "dist"),
    emptyOutDir: false,
  },
});
