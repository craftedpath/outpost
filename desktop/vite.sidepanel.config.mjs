import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const root = fileURLToPath(new URL("./sidepanel/", import.meta.url));

/**
 * The Chrome extension's side panel. It builds into the extension folder, which
 * Outpost copies to Application Support for Chrome to load unpacked. The output
 * is generated and git-ignored.
 */
export default defineConfig({
  root,
  base: "./",
  build: {
    outDir: fileURLToPath(new URL("./electron/computers/chrome-extension/sidepanel/", import.meta.url)),
    emptyOutDir: true,
    target: "esnext",
    // MV3 extension pages may not run inline scripts; keep Vite from inlining its module preload helper.
    modulePreload: false,
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 1200,
  },
  plugins: [react()],
});
