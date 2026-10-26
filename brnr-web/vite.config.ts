import { defineConfig } from "vite";
import { configDefaults } from "vitest/config";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      // injectRegister: false — we handle registration ourselves in main.tsx
      // so we can show an update prompt
      injectRegister: false,
      registerType: "prompt",
      // Strategy: generateSW (Workbox generates the SW during build)
      strategies: "generateSW",
      workbox: {
        // Precache everything Vite emits (JS, CSS, fonts, icons)
        globPatterns: ["**/*.{js,css,html,svg,png,woff,woff2,ico,webmanifest}"],
        // Network-first for navigation (ensures fresh HTML on reload)
        // Cache-first for assets (they're hashed, safe to cache forever)
        runtimeCaching: [
          {
            // API calls — network only, never cache
            urlPattern: /^https:\/\/brnr-api\.ashwinsathian\.com\//,
            handler: "NetworkOnly",
          },
          {
            // socket.io — never cache
            urlPattern: /\/socket\.io\//,
            handler: "NetworkOnly",
          },
          {
            // Fonts from CDNs (fontsource self-hosted so these are just precached)
            urlPattern: /\.(?:woff2?|ttf|otf|eot)$/i,
            handler: "CacheFirst",
            options: {
              cacheName: "brnr-fonts",
              expiration: { maxAgeSeconds: 60 * 60 * 24 * 365 },
            },
          },
        ],
        // SPA routing: serve index.html for all navigations the SW intercepts
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/v1/, /^\/socket\.io/],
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
            { name: "crypto", test: /[\\/]node_modules[\\/](@brnr[\\/]e2ee|@noble)[\\/]/ },
            { name: "socketio", test: /[\\/]node_modules[\\/](socket\.io-client|engine\.io-client|socket\.io-parser|engine\.io-parser)[\\/]/ },
          ],
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/v1": {
        target: "http://127.0.0.1:3000",
        changeOrigin: true,
        ws: true,
      },
    },
  },
  // Preview is the local test stack (DEVELOPMENT.md): loopback only, and no
  // inherited dev proxy, which would forward to the production API on :3000.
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
  },
});
