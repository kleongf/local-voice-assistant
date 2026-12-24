import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/** The page that shows an artifact, on this computer and in the cloud. */
export default defineConfig({
  root: "src/viewer",
  resolve: { alias: { "@shared": resolve("src/shared") } },
  plugins: [react(), tailwindcss()],
  build: {
    outDir: resolve("out/viewer"),
    emptyOutDir: true,
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 2000,
  },
});
