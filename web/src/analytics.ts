/**
 * Browser analytics: Google Analytics 4, PostHog and Vercel Web Analytics behind one `track()`.
 *
 * - Until the visitor accepts, everything runs without cookies: GA4 in Consent Mode (denied),
 *   PostHog with in-memory persistence and no session replay.
 * - Accepting turns on GA4 cookies, PostHog persistence and session replay.
 * - Ad storage, ad personalisation and Google signals are always off.
 * - A missing ID turns that tool off, so local builds send nothing.
 * - Never send free text (chat messages, search text) or map coordinates as event properties.
 */
import { inject as injectVercel, track as vercelTrack } from "@vercel/analytics";
import { injectSpeedInsights } from "@vercel/speed-insights";
import type { PostHog } from "posthog-js";

const GA_ID = import.meta.env.VITE_GA_ID as string | undefined;
const POSTHOG_KEY = import.meta.env.VITE_POSTHOG_KEY as string | undefined;

export type Consent = "granted" | "denied" | "unset";
type Params = Record<string, string | number | boolean>;

const STORAGE_KEY = "bft:consent";
const listeners = new Set<() => void>();

declare global {
  interface Window { dataLayer?: unknown[]; gtag?: (...args: unknown[]) => void }
}

/** The address the visitor arrived on: the app rewrites the URL as the map moves, which would lose ?utm_* tags. */
const entryHref = location.href;

export function getConsent(): Consent {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return v === "granted" || v === "denied" ? v : "unset";
  } catch { return "unset"; }
}

export function subscribeConsent(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

export function setConsent(value: Consent): void {
  try {
    if (value === "unset") localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, value);
  } catch { /* storage blocked: the choice lasts for this page view only */ }
  applyConsent(value === "granted");
  listeners.forEach((fn) => fn());
}

function startGoogle(granted: boolean): void {
  if (!GA_ID) return;
  window.gtag = function () {
    // gtag.js reads the `arguments` object, not an array
    // eslint-disable-next-line prefer-rest-params
    (window.dataLayer = window.dataLayer ?? []).push(arguments);
  };
  window.gtag("consent", "default", {
    ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied",
    analytics_storage: granted ? "granted" : "denied",
  });
  window.gtag("js", new Date());
  window.gtag("config", GA_ID, { send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false });
  const s = document.createElement("script");
  s.async = true;
  s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GA_ID)}`;
  document.head.appendChild(s);
}

let posthog: PostHog | null = null;
const queue: Array<(ph: PostHog) => void> = [];
function withPostHog(fn: (ph: PostHog) => void): void {
  if (posthog) fn(posthog);
  else if (POSTHOG_KEY) queue.push(fn);
}

function startPostHog(granted: boolean): void {
  if (!POSTHOG_KEY) return;
  void import("posthog-js").then(({ default: ph }) => {
    ph.init(POSTHOG_KEY, {
      api_host: "/ingest",
      ui_host: "https://eu.posthog.com",
      defaults: "2026-01-30",
      persistence: granted ? "localStorage+cookie" : "memory",
      person_profiles: "identified_only",
      capture_pageview: false,
      capture_pageleave: true,
      autocapture: false, // the app records its own named events; autocapture would add noise on the map canvas
      respect_dnt: true,
      disable_session_recording: !granted,
      session_recording: { maskAllInputs: true },
    });
    posthog = ph;
    queue.splice(0).forEach((fn) => fn(ph));
  });
}

let started = false;
/** Safe to call more than once. */
export function initAnalytics(): void {
  if (started) return;
  started = true;
  const granted = getConsent() === "granted";
  injectVercel();
  injectSpeedInsights();
  startGoogle(granted);
  startPostHog(granted);
}

function applyConsent(granted: boolean): void {
  window.gtag?.("consent", "update", { analytics_storage: granted ? "granted" : "denied" });
  withPostHog((ph) => {
    ph.set_config({ persistence: granted ? "localStorage+cookie" : "memory", disable_session_recording: !granted });
    if (granted) ph.startSessionRecording(); else ph.stopSessionRecording();
  });
}

let firstView = true;
/** One page view per visit: this is a single-page app, and map moves are not page views. */
export function pageview(): void {
  const href = firstView ? entryHref : location.href;
  firstView = false;
  const utm: Params = {};
  new URL(href).searchParams.forEach((v, k) => { if (k.startsWith("utm_")) utm[k] = v; });
  window.gtag?.("event", "page_view", { page_location: href, page_title: document.title });
  withPostHog((ph) => ph.capture("$pageview", { $current_url: href, ...utm }));
}

export function track(name: string, params: Params = {}): void {
  window.gtag?.("event", name, params);
  withPostHog((ph) => ph.capture(name, params));
  vercelTrack(name, params);
}
