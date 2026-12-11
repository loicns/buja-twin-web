import { defineConfig } from "vite";

export default defineConfig({
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 1200, // maplibre-gl alone is about 1 MB before gzip
    // MapLibre in a chunk of its own: its hash only changes when the library does, so returning visitors keep it cached
    // the app and the method page
    rollupOptions: { input: { main: "index.html", scenarios: "scenarios.html" }, output: { manualChunks: { maplibre: ["maplibre-gl"] } } },
  },
  // `npx vercel dev --listen 3000` serves /api/chat locally (needs web/.env.local with the key)
  server: { proxy: { "/api": "http://localhost:3000" } },
  preview: { headers: { "Content-Security-Policy": "default-src 'self'; script-src 'self' https://www.googletagmanager.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://tiles.openfreemap.org https://*.google-analytics.com https://*.googletagmanager.com; connect-src 'self' https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com https://pub-7368a1bf7f2b44898e1f5028f7fdb733.r2.dev https://tiles.openfreemap.org https://*.lambda-url.eu-west-1.on.aws; worker-src blob:; child-src blob:; font-src 'self' data:; frame-ancestors 'self'; base-uri 'self'; form-action 'none'" } },
});
