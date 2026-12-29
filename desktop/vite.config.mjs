import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { codeDevPlugin } from "./scripts/code-dev-plugin.mjs";
import { orgoDevPlugin } from "./scripts/orgo-dev-plugin.mjs";

export default defineConfig(({ command }) => ({
  base: "./",
  build: {
    outDir: "dist/client",
    target: "esnext",
    // Rollup resolves glob imports before it drops main.jsx's DEV branch.
    // Keep the optional, local QA registry out of the production module graph.
    rollupOptions: { external: ["../__qa/pages.js"] },
    // The app loads these files from its own bundle, not over a network, so Vite's 500 kB advice for
    // websites does not apply. The limit sits above the main chunk (about 1,460 kB in Nov 2026) so the
    // build still warns if that chunk grows by a third.
    chunkSizeWarningLimit: 2000,
  },
  optimizeDeps: {
    include: ["react", "react-dom/client", "ghostty-web"],
    esbuildOptions: { target: "esnext" },
  },
  server: {
    host: "127.0.0.1",
    allowedHosts: ["terminal.local"],
    warmup: {
      clientFiles: ["./src/main.jsx"],
    },
  },
  plugins: [react(), ...(command === "serve" ? [orgoDevPlugin(), codeDevPlugin()] : [])],
}));
