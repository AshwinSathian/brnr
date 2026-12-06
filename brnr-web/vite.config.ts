import { defineConfig } from "vite";
import { configDefaults } from "vitest/config";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import type { Plugin } from "vite";

// Preloads the display and body faces (src/index.css) so the first paint doesn't swap fonts.
// Mono only shows chat codes, so it loads on demand.
const PRELOAD = /^(bricolage-grotesque-display-700|figtree-latin-wght-normal)-.*\.woff2$/;
const fontPreload = (): Plugin => ({
  name: "brnr-font-preload",
  transformIndexHtml: (_html, { bundle }) =>
    Object.keys(bundle ?? {})
      .filter((f) => PRELOAD.test(f.split("/").pop() ?? ""))
      .map((f) => ({ tag: "link", injectTo: "head", attrs: { rel: "preload", href: `/${f}`, as: "font", type: "font/woff2", crossorigin: "" } })),
});

// index.html stamps <meta name="brnr-build">; scripts/release.mjs sets the release id.
process.env.VITE_BUILD_ID ??= "dev";

export default defineConfig({
  plugins: [
    react(),
    fontPreload(),
    VitePWA({
      // injectRegister: false — we handle registration ourselves in main.tsx
      // so we can show an update prompt
      injectRegister: false,
      registerType: "prompt",
      // Strategy: generateSW (Workbox generates the SW during build)
      strategies: "generateSW",
      workbox: {
        // Precache everything Vite emits (JS, CSS, fonts, icons)
        globPatterns: ["**/*.{js,css,html,svg,png,woff2,ico}", "manifest.json"],
        // Install icons are fetched by the browser when needed; no need to precache 400 KB of PNGs.
        globIgnores: ["icons/**", "apple-touch-icon.png", "screenshots/**", "og-image.png"],
        // SPA routing: serve index.html for all navigations the SW intercepts
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/v1/],
        // Focuses the tab when someone clicks the join notification (O6).
        importScripts: ["/sw-notify.js"],
        // Clean old caches on activate
        cleanupOutdatedCaches: true,
        // Claim clients immediately after activation
        clientsClaim: true,
        skipWaiting: false,  // We control this via the update prompt
      },
      manifest: false,  // We maintain our own manifest.json in public/
      devOptions: {
        enabled: false,  // Disable SW in dev to avoid stale cache confusion
      },
    }),
  ],
  // VITE_PROFILE=1: a measuring build (React Profiler counts bubble renders); never deployed.
  resolve: process.env.VITE_PROFILE === "1" ? { alias: { "react-dom/client": "react-dom/profiling" } } : {},
  build: {
    // Browser floor (DEVELOPMENT.md): Popover API, light-dark(), <dialog>, Web Locks.
    target: ["chrome123", "edge123", "safari17.5", "firefox125"],
    outDir: "dist",
    sourcemap: false,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "react", test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: "router", test: /[\\/]node_modules[\\/](react-router|react-router-dom)[\\/]/ },
            { name: "icons", test: /[\\/]node_modules[\\/]lucide-react[\\/]/ },
            { name: "crypto", test: /[\\/]node_modules[\\/](brnr-e2ee|@noble|zod)[\\/]/ },
          ],
        },
      },
    },
  },
  server: {
    port: 5173,
    // brnr-worker's `npm run dev` (wrangler dev, pinned to 8792 because 8787 is often taken): the
    // REST calls, the room socket and the status check. Its Origin check wants this origin in
    // ALLOWED_ORIGINS: `npm -w brnr-worker run dev -- --var ALLOWED_ORIGINS:http://localhost:5173`.
    proxy: {
      "/v1": { target: "http://localhost:8792", changeOrigin: true, ws: true },
      "/__brnr": { target: "http://localhost:8792", changeOrigin: true },
    },
  },
  // Preview: loopback only, and no inherited dev proxy to a local worker. The e2e stack is not
  // preview: scripts/e2e-stack.sh serves dist-e2e through wrangler, with brnr-worker behind it.
  preview: {
    port: 4175,
    host: "127.0.0.1",
    proxy: {},
  },
  test: {
    // The Playwright E2E suite (tests/e2e/**) has its own runner/config
    // (playwright.config.ts) and must not be collected by vitest's default
    // *.spec.ts glob.
    exclude: [...configDefaults.exclude, "tests/e2e/**"],
    // The session core must stay tested (O4, Phase S AC).
    coverage: {
      provider: "v8",
      include: ["src/chat/**"],
      exclude: ["**/*.test.ts"],
      reporter: ["text-summary"],
      thresholds: { lines: 85 },
    },
  },
});
