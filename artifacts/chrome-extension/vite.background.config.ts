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
      entry: path.resolve(import.meta.dirname, "src/background.ts"),
      formats: ["iife"],
      name: "BackgroundScript",
    },
    rollupOptions: {
      output: {
        entryFileNames: "background.js",
      },
    },
    outDir: path.resolve(import.meta.dirname, "dist"),
    emptyOutDir: false,
  },
});
