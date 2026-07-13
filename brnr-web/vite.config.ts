import { defineConfig } from "vite";
import { configDefaults } from "vitest/config";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      // injectRegister: null — we handle registration ourselves in main.tsx
      // so we can show an update prompt
      injectRegister: null,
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
        navigateFallbackDenylist: [/^\/v1/, /^\/socket\.io/, /^\/offline\.html/],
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
    outDir: "dist",
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ["react", "react-dom"],
          router: ["react-router-dom"],
          icons: ["lucide-react"],
          crypto: ["tweetnacl", "tweetnacl-util"],
          socketio: ["socket.io-client"],
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/v1": {
        target: "http://localhost:3000",
        changeOrigin: true,
        ws: true,
      },
    },
  },
  preview: {
    port: 4174,
    host: true,
  },
  test: {
    // The Playwright E2E suite (tests/e2e/**) has its own runner/config
    // (playwright.config.ts) and must not be collected by vitest's default
    // *.spec.ts glob.
    exclude: [...configDefaults.exclude, "tests/e2e/**"],
  },
});
