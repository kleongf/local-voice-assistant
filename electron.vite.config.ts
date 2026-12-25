import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";
import type { Plugin } from "vite";

const alias = { "@shared": resolve("src/shared") };

/**
 * Answers come from a language model, so the window may only load what ships
 * with the app. In particular, an image link in an answer cannot call out to
 * the internet. The development server needs looser rules, so this applies to
 * builds only.
 */
const contentSecurityPolicy: Plugin = {
  name: "content-security-policy",
  apply: "build",
  transformIndexHtml: () => [
    {
      tag: "meta",
      attrs: {
        "http-equiv": "Content-Security-Policy",
        content: [
          "default-src 'none'",
          "script-src 'self'",
          "style-src 'self' 'unsafe-inline'",
          "font-src 'self'",
          "img-src 'self' data:",
          "connect-src 'self'",
          // Artifacts, from the app's own server.
          "frame-src http://127.0.0.1:*",
          "base-uri 'none'",
          "form-action 'none'",
        ].join("; "),
      },
      injectTo: "head-prepend",
    },
  ],
};

export default defineConfig({
  main: {
    resolve: { alias },
    build: { rollupOptions: { input: "src/main/index.ts" } },
  },
  preload: {
    resolve: { alias },
    build: {
      rollupOptions: {
        input: "src/preload/index.ts",
        // A sandboxed preload script has to be CommonJS.
        output: { format: "cjs", entryFileNames: "index.cjs" },
      },
    },
  },
  renderer: {
    root: "src/renderer",
    resolve: { alias },
    plugins: [react(), tailwindcss(), contentSecurityPolicy],
    build: {
      rollupOptions: { input: "src/renderer/index.html" },
      assetsInlineLimit: 0,
      chunkSizeWarningLimit: 2000,
    },
  },
});
