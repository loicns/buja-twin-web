/**
 * Handler-level check of api/chat.ts with Gemini mocked. Set CHAT_FIXTURE_DIR to use an offline release.
 * Run from web/:  node scripts/chat-check.ts      (Node 23.6+ runs TypeScript directly)
 * Covers: normal answer, per-visitor cap, daily cap, Gemini 429 (then the one-minute cool-down), Gemini 500, timeout.
 */
import { POST, _resetForTests } from "../api/chat.ts";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const realFetch = globalThis.fetch;
const fixtureDir = process.env.CHAT_FIXTURE_DIR;
const fixtureCatalog = fixtureDir ? JSON.parse(await readFile(resolve(fixtureDir, "catalog.json"), "utf8")) : null;
if (fixtureDir) process.env.DATA_URL = "https://buja-fixture.invalid";
let gemini: (n: number) => Promise<Response> = async () => new Response("{}", { status: 500 });
let geminiCalls = 0;
let currentLookups = 0;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.includes("generativelanguage.googleapis.com")) return gemini(++geminiCalls);
  if (fixtureDir && fixtureCatalog && url.startsWith("https://buja-fixture.invalid/")) {
    const path = new URL(url).pathname;
    if (path === "/current.json") {
      currentLookups++;
      return Response.json({ current: fixtureCatalog.version });
    }
    const prefix = `/${fixtureCatalog.version}/`;
    if (!path.startsWith(prefix)) return new Response(null, { status: 404 });
    try { return new Response(await readFile(resolve(fixtureDir, path.slice(prefix.length)), "utf8")); }
    catch { return new Response(null, { status: 404 }); }
  }
  return realFetch(input, init);
}) as typeof fetch;

const ok = (text: string): Response => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }), { status: 200 });
const ask = (ip = "198.51.100.1", question = "Which neighbourhoods are most affected?", release?: string): Promise<Response> =>
  POST(new Request("https://buja.servunt.com/api/chat", {
    method: "POST",
    headers: { origin: "https://buja.servunt.com", "x-forwarded-for": ip, "content-type": "application/json" },
    body: JSON.stringify({ lang: "en", messages: [{ role: "user", content: question }], view: { scenario: "s2" },
      ...(release ? { release, mapActions: true } : {}) }),
  }));

let failed = 0;
const check = (name: string, cond: boolean, detail: unknown = ""): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}`, cond ? "" : detail);
  if (!cond) failed++;
};
const roundedPeople = (n: number): boolean => (n >= 1000 ? n % 100 === 0 : n % 10 === 0);
const log = console.log;
const quiet = async <T>(f: () => Promise<T>): Promise<T> => { const e = console.error; console.log = () => {}; console.error = () => {}; try { return await f(); } finally { console.log = log; console.error = e; } };
const env = process.env as Record<string, string | undefined>;
env.GEMINI_API_KEY = "test-key";
env.GEMINI_MODELS = "model-a,model-b";

// 1. Normal answer
_resetForTests(); geminiCalls = 0; gemini = async () => ok("About 1,200 people (modelled).");
let r = await quiet(() => ask()); let b = await r.json();
check("normal answer", r.status === 200 && b.answer === "About 1,200 people (modelled).", b);

// 2. Per-visitor cap: 2 per 10 minutes, the third question gets the fallback without calling Gemini
_resetForTests(); env.CHAT_IP_MAX = "2"; geminiCalls = 0;
await quiet(() => ask("203.0.113.7")); await quiet(() => ask("203.0.113.7"));
r = await quiet(() => ask("203.0.113.7")); b = await r.json();
check("visitor cap -> fallback", r.status === 200 && b.fallback?.reason === "visitor_limit" && geminiCalls === 2, { status: r.status, b, geminiCalls });
r = await quiet(() => ask("203.0.113.8")); b = await r.json();
check("other visitor still answered", !!b.answer, b);
delete env.CHAT_IP_MAX;

// 3. Daily cap
_resetForTests(); env.CHAT_DAILY_MAX = "1"; geminiCalls = 0;
await quiet(() => ask("192.0.2.1"));
r = await quiet(() => ask("192.0.2.2")); b = await r.json();
check("daily cap -> fallback", r.status === 200 && b.fallback?.reason === "daily_limit" && geminiCalls === 1, { b, geminiCalls });
delete env.CHAT_DAILY_MAX;

// 4. Gemini 429 on every model, then the cool-down skips Gemini
_resetForTests(); geminiCalls = 0; gemini = async () => new Response('{"error":{"code":429}}', { status: 429 });
r = await quiet(() => ask("192.0.2.10")); b = await r.json();
check("Gemini 429 -> fallback", r.status === 200 && b.fallback?.reason === "models_busy" && geminiCalls === 2, { b, geminiCalls });
const f = b.fallback;
check("fallback has the three scenarios", f?.scenarios?.length === 3 && f.scenarios.every((s: { people_over_0p5m: number }) => roundedPeople(s.people_over_0p5m)), f?.scenarios);
check("fallback top neighbourhoods rounded", f?.top_neighbourhoods?.length > 0 && f.top_neighbourhoods.every((z: { people_over_0p5m: number }) => roundedPeople(z.people_over_0p5m)), f?.top_neighbourhoods);
check("fallback scenario follows the view", f?.scenario === "s2" && typeof f?.release === "string", f);
r = await quiet(() => ask("192.0.2.11")); b = await r.json();
check("cool-down -> fallback, no Gemini call", b.fallback?.reason === "models_busy" && geminiCalls === 2, { b, geminiCalls });

// 5. Gemini 500
_resetForTests(); gemini = async () => new Response("oops", { status: 500 });
r = await quiet(() => ask("192.0.2.20")); b = await r.json();
check("Gemini 500 -> fallback", r.status === 200 && b.fallback?.reason === "models_busy", b);

// 6. Gemini timeout
_resetForTests(); gemini = async () => { throw new DOMException("The operation timed out.", "TimeoutError"); };
r = await quiet(() => ask("192.0.2.30")); b = await r.json();
check("Gemini timeout -> fallback", r.status === 200 && b.fallback?.reason === "models_busy", b);

// 7. Gemini 403 (bad key) and empty answer
_resetForTests(); gemini = async () => new Response("denied", { status: 403 });
r = await quiet(() => ask("192.0.2.40")); b = await r.json();
check("Gemini 403 -> fallback", b.fallback?.reason === "upstream_error", b);
_resetForTests(); gemini = async () => ok("  ");
r = await quiet(() => ask("192.0.2.41")); b = await r.json();
check("empty answer -> fallback", b.fallback?.reason === "empty", b);

if (fixtureCatalog?.places) {
  const toolCall = (name: string, args: unknown) => Response.json({ candidates: [
    { content: { parts: [{ functionCall: { name, args } }] } },
  ] });
  _resetForTests();
  currentLookups = 0;
  gemini = async () => toolCall("focus_place", { placeId: "bridge-ntahangwa-rn5", lng: 0, lat: 0 });
  r = await quiet(() => ask("192.0.2.42", "Could you take me to the RN5 crossing?", fixtureCatalog.version));
  b = await r.json();
  check("pinned action uses only allowlisted data from the requested release", b.release === fixtureCatalog.version &&
    b.action?.placeId === "bridge-ntahangwa-rn5" && b.action?.lng === undefined && currentLookups === 0, b);
  gemini = async () => toolCall("focus_place", { placeId: "unknown" });
  r = await quiet(() => ask("192.0.2.43", "Show an unknown place", fixtureCatalog.version));
  b = await r.json();
  check("an invented place cannot move the map", !b.action && b.fallback?.reason === "empty", b);
  gemini = async () => toolCall("filter_facilities", { category: "clinic" });
  r = await quiet(() => ask("192.0.2.44", "Show clinics near the river", fixtureCatalog.version));
  b = await r.json();
  check("a citywide action cannot drop the requested area constraint", !b.action, b);
}

console.log("\nSample fallback:", JSON.stringify(f, null, 1));
console.log(failed ? `\n${failed} check(s) failed` : "\nAll checks passed");
process.exit(failed ? 1 : 0);
