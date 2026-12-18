import { $, h } from "../dom";
import { track } from "../analytics";
import { getLang, nf, people, t } from "../i18n";
import type { AppState } from "../state";

interface Msg { role: "user" | "model"; text: string }
/** The server's data-only answer when the assistant is over a cap or Gemini is unavailable. Numbers come from the release. */
interface Fallback {
  reason: string; release: string; scenario: string;
  scenarios: { id: string; km2_over_0p5m: number | null; buildings_over_0p5m: number | null; people_over_0p5m: number | null }[];
  top_neighbourhoods: { name: string; people_over_0p5m: number }[];
}
export interface ChatContext {
  state: () => AppState;
  view: () => { z: number; x: number; y: number };
  selected: () => Record<string, number | string> | null;
  release: string;
  apply: (action: unknown) => boolean;
}

/** Minimal, safe rendering of the model's answer: paragraphs, "- " bullets and **bold**. No HTML is ever inserted. */
function renderAnswer(text: string): HTMLElement {
  const box = h("div", { class: "msg-body" });
  const inline = (s: string): Node[] => s.split(/(\*\*[^*]+\*\*)/g).filter(Boolean).map((p) => (p.startsWith("**") && p.endsWith("**") ? h("strong", {}, p.slice(2, -2)) : document.createTextNode(p)));
  let list: HTMLElement | null = null;
  for (const line of text.split("\n")) {
    const m = /^\s*[-*•]\s+(.*)$/.exec(line);
    if (m) { if (!list) { list = h("ul", {}); box.append(list); } list.append(h("li", {}, ...inline(m[1]))); continue; }
    list = null;
    if (line.trim()) box.append(h("p", {}, ...inline(line)));
  }
  return box;
}

/** Deterministic text for a fallback, in the interface language; scenarios with a missing figure are left out. */
function fallbackText(f: Fallback): string {
  const lines = [t("chat_fb_head", { release: f.release })];
  for (const s of f.scenarios) {
    if (s.people_over_0p5m === null || s.buildings_over_0p5m === null || s.km2_over_0p5m === null) continue;
    lines.push(`- ${t("chat_fb_row", { name: t(`sc_${s.id}`), note: t(`sc_${s.id}_note`), p: people(s.people_over_0p5m), b: nf(s.buildings_over_0p5m), km: nf(s.km2_over_0p5m, 1) })}`);
  }
  if (f.top_neighbourhoods.length) {
    lines.push("", t("chat_fb_top", { name: t(`sc_${f.scenario}`).toLowerCase() }));
    for (const z of f.top_neighbourhoods) lines.push(`- ${t("chat_fb_zone", { name: z.name, p: people(z.people_over_0p5m) })}`);
  }
  lines.push("", t("chat_fb_foot"));
  return lines.join("\n");
}

export function initChat(ctx: ChatContext): { rebuild(): void; ask(text: string): void } {
  const history: Msg[] = [];
  const panel = $("chat");
  const log = $("chat-log");
  let pending: AbortController | null = null;
  let generation = 0;

  const add = (who: "user" | "model" | "sys", content: string | HTMLElement, label?: string): HTMLElement => {
    const el = h("div", { class: `msg msg-${who}` }, who === "sys" ? null : h("div", { class: "msg-who" }, label ?? (who === "user" ? t("chat_you") : t("chat_ai"))),
      typeof content === "string" ? h("div", { class: "msg-body" }, h("p", {}, content)) : content);
    log.append(el);
    log.scrollTop = log.scrollHeight;
    return el;
  };

  async function send(text: string): Promise<void> {
    text = text.trim();
    if (!text || pending) return;
    if (text.length > 600) { add("sys", t("chat_too_long")); return; }
    pending = new AbortController();
    const requestGeneration = generation;
    const sentAt = performance.now();
    track("chat_message_sent", { chars: text.length, turn: history.length + 1 });
    ($("chat-send") as HTMLButtonElement).disabled = true;
    history.push({ role: "user", text });
    add("user", text);
    const wait = add("sys", t("chat_thinking"));
    wait.dataset.waiting = "";
    try {
      const st = ctx.state();
      const view = ctx.view();
      const viewStillMatches = (): boolean => {
        const current = ctx.view();
        return st === ctx.state() && view.x === current.x && view.y === current.y && view.z === current.z;
      };
      const r = await fetch("/api/chat", {
        signal: pending.signal,
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          lang: getLang(),
          release: ctx.release,
          mapActions: true,
          messages: history.slice(-8).map((m) => ({ role: m.role, content: m.text })),
          view: {
            scenario: st.scenario, layers: Object.entries(st.layers).filter(([, v]) => v.on).map(([k]) => k),
            map: view, selected: ctx.selected(),
          },
        }),
      });
      wait.remove();
      if (generation !== requestGeneration) return;
      if (!viewStillMatches()) { history.pop(); return; }
      if (!r.ok) track("chat_failed", { status: r.status });
      if (r.status === 503) { add("sys", t("chat_not_configured")); history.pop(); return; }
      if (r.status === 429) { add("sys", t("chat_busy")); history.pop(); return; }
      if (!r.ok) throw new Error(String(r.status));
      const res = (await r.json()) as { answer?: string; fallback?: Fallback; action?: unknown; release?: string };
      if (generation !== requestGeneration) return;
      if (!viewStillMatches()) { history.pop(); return; }
      if (res.release === ctx.release && res.action && ctx.apply(res.action)) {
        history.pop();
        close(false);
        return;
      }
      if (res.fallback) {
        // Data-only answer: not added to the history, so the next question goes to the model as a fresh user turn.
        track("chat_fallback", { reason: res.fallback.reason });
        history.pop();
        add("sys", t(res.fallback.reason === "visitor_limit" ? "chat_fb_limit" : "chat_fb_busy"));
        add("model", renderAnswer(fallbackText(res.fallback)), t("chat_fb_who"));
        return;
      }
      const answer = res.answer;
      if (!answer) throw new Error("no answer");
      track("chat_answered", { ms: Math.round(performance.now() - sentAt) });
      history.push({ role: "model", text: answer });
      add("model", renderAnswer(answer));
    } catch (err) {
      if (generation !== requestGeneration) return;
      console.error(err);
      track("chat_failed", { status: 0 });
      wait.remove();
      add("sys", t("chat_error"));
      history.pop();
    } finally {
      if (generation === requestGeneration) {
        pending = null;
        ($("chat-send") as HTMLButtonElement).disabled = false;
      }
    }
  }

  function cancelPending(): void {
    generation++;
    if (pending) {
      pending.abort();
      pending = null;
      if (history.at(-1)?.role === "user") history.pop();
      log.querySelector("[data-waiting]")?.remove();
      ($("chat-send") as HTMLButtonElement).disabled = false;
    }
  }

  function rebuild(): void {
    cancelPending();
    log.replaceChildren();
    $("chat-title").textContent = t("chat_title");
    $("chat-note").textContent = t("chat_note");
    ($("chat-input") as HTMLTextAreaElement).placeholder = t("chat_placeholder");
    $("chat-send").textContent = t("chat_send");
    $("chat-clear").textContent = t("chat_clear");
    $("chat-close").setAttribute("aria-label", t("chat_close"));
    add("sys", t("chat_hello"));
    $("chat-chips").replaceChildren(...["chat_s1", "chat_s2", "chat_s3", "chat_s4"].map((k) => {
      const b = h("button", { type: "button", class: "chip" }, t(k));
      b.addEventListener("click", () => void send(t(k)));
      return b;
    }));
    history.length = 0;
  }

  const form = $("chat-form") as HTMLFormElement;
  const input = $("chat-input") as HTMLTextAreaElement;
  form.addEventListener("submit", (e) => { e.preventDefault(); if (pending || !input.value.trim()) return; const v = input.value; input.value = ""; void send(v); });
  input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
  $("chat-clear").addEventListener("click", rebuild);
  const close = (focus = true): void => {
    cancelPending();
    panel.hidden = true;
    $("ask").setAttribute("aria-expanded", "false");
    if (focus) (document.querySelector<HTMLElement>("#find-trigger:not([hidden])") ?? $("ask")).focus();
  };
  $("chat-close").addEventListener("click", () => close());
  $("ask").addEventListener("click", () => {
    if (!panel.hidden) { close(); return; }
    panel.hidden = false;
    track("chat_opened");
    $("ask").setAttribute("aria-expanded", String(!panel.hidden));
    if (!panel.hidden) input.focus();
  });
  panel.addEventListener("keydown", (e) => { if (e.key === "Escape") $("chat-close").click(); });
  rebuild();
  return { rebuild, ask: (text: string) => {
    cancelPending();
    panel.hidden = false;
    $("ask").setAttribute("aria-expanded", "true");
    input.focus();
    void send(text);
  } };
}
