import path from "node:path";

import { defineConfig } from "vite";

/** The site effects bundle (src/site-fx): one self-contained IIFE file. Run via scripts/build-site-fx.mjs. */
export default defineConfig({
  publicDir: false,
  resolve: { alias: { "@": path.resolve(__dirname, "./src") } },
  build: {
    outDir: ".tmp/site-fx",
    emptyOutDir: true,
    target: "es2019",
    minify: "esbuild",
    lib: { entry: path.resolve(__dirname, "src/site-fx/index.ts"), formats: ["iife"], name: "EvdFxBundle", fileName: () => "fx.js" },
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
