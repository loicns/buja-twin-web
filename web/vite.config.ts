import { defineConfig, type PreviewServer, type ViteDevServer } from "vite";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Keep the large versioned scientific packages outside the JavaScript build.
// A deployment must explicitly supply the reviewed package before switching views.
// CITY_DIST names another local release folder, to look at a package before it is published.
const release = process.env.CITY_DIST || fileURLToPath(new URL("../dist/v20261217/", import.meta.url));
const folder = join(release, "city/");
// Zones of the design studio live apart: a published city folder never changes.
const zones = fileURLToPath(new URL("../dist/zones/", import.meta.url));
const studio = process.env.VITE_STUDIO === "1";
const city = process.env.BUJA_VIEW === "city" || (process.env.BUJA_VIEW !== "pilot" &&
  (Boolean(process.env.VITE_CITY_URL) || existsSync(join(folder, "s2.json"))));
function localCity(server: ViteDevServer | PreviewServer) {
  server.middlewares.use("/city-data", (req, res, next) => {
    const name = req.url?.split("?")[0].slice(1) ?? "";
    const zone = /^zones\/(?:index\.json|[a-z0-9-]{1,40}\/(?:zone\.json|[a-z0-9-]{1,40}\.gz))$/.test(name);
    const lab = name === "lab.json"; // the before/after figures sit beside the city package in a release
    if ((!lab && !zone && !/^(?:(?:s[123]|live|scene)[-a-zA-Z0-9_.]*|sites|orbit-reference)\.(?:gz|json|jpg|webp|bin|glb)$/.test(name))
      || (req.method !== "GET" && req.method !== "HEAD")) return next();
    const path = zone ? join(zones, name.slice(6)) : lab ? join(folder, "../lab/lab.json") : join(folder, name);
    const file = statSync(path, { throwIfNoEntry: false });
    if (!file?.isFile()) { res.writeHead(404).end(); return; }
    res.setHeader("Content-Length", file.size);
    res.setHeader("Content-Type", name.endsWith(".json") ? "application/json" :
      name.endsWith(".webp") ? "image/webp" : name.endsWith(".jpg") ? "image/jpeg" : "application/octet-stream");
    res.setHeader("Cache-Control", "no-cache");
    if (req.method === "HEAD") { res.end(); return; }
    createReadStream(path).on("error", () => res.destroy()).pipe(res);
  });
}

export default defineConfig({
  plugins: [{
    name: "buja-city",
    configureServer: localCity,
    configurePreviewServer: localCity,
    transformIndexHtml: { order: "pre", handler(html, ctx) {
      return city && ctx.filename.endsWith("/index.html")
        ? readFileSync(new URL("./city-shell.html", import.meta.url), "utf8") : html;
    } },
  }],
  worker: { format: "es" },
  // The browser simulator does not agree with SFINCS yet: off unless VITE_SIMULATOR=1 (see README.md)
  // The design studio is built only with VITE_STUDIO=1: it is for local demonstrations.
  define: { __SIMULATOR__: JSON.stringify(process.env.VITE_SIMULATOR === "1"), __STUDIO__: JSON.stringify(studio) },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 1200, // maplibre-gl alone is about 1 MB before gzip
    // MapLibre in a chunk of its own: its hash only changes when the library does, so returning visitors keep it cached
    // the app and the method page
    rollupOptions: { input: { main: "index.html", scenarios: "scenarios.html", ...(studio ? { studio: "studio.html" } : {}) }, output: { manualChunks: city ? undefined : { maplibre: ["maplibre-gl"] } } },
  },
  // `npx vercel dev --listen 3000` serves /api/chat locally (needs web/.env.local with the key)
  server: { proxy: { "/api": "http://localhost:3000" } },
  preview: { headers: { "Content-Security-Policy": "default-src 'self'; script-src 'self' https://www.googletagmanager.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://tiles.openfreemap.org https://pub-7368a1bf7f2b44898e1f5028f7fdb733.r2.dev https://*.google-analytics.com https://*.googletagmanager.com; connect-src 'self' https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com https://pub-7368a1bf7f2b44898e1f5028f7fdb733.r2.dev https://tiles.openfreemap.org https://*.lambda-url.eu-west-1.on.aws" + (studio ? " http://127.0.0.1:5190" : "") + "; worker-src 'self' blob:; child-src blob:; font-src 'self' data:; frame-ancestors 'self'; base-uri 'self'; form-action 'none'" } },
});
