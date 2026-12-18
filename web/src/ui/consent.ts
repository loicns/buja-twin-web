import { h } from "../dom";
import { setConsent, subscribeConsent } from "../analytics";
import { PRIVACY_URL } from "../config";
import { t } from "../i18n";

let box: HTMLElement | null = null;
let open = false;

/** Open optional cookie settings on request so they never cover the first map view. */
function render(focus = false): void {
  box?.remove();
  box = null;
  if (!open) return;
  const accept = h("button", { type: "button", class: "btn-primary" }, t("consent_accept"));
  const decline = h("button", { type: "button", class: "btn-secondary" }, t("consent_decline"));
  accept.addEventListener("click", () => setConsent("granted"));
  decline.addEventListener("click", () => setConsent("denied"));
  box = h("div", { class: "consent", role: "region", "aria-label": t("consent_label") },
    h("p", {}, t("consent_text"), " ", h("a", { href: PRIVACY_URL, target: "_blank", rel: "noopener" }, t("privacy"))), h("div", { class: "consent-actions" }, accept, decline));
  document.body.append(box);
  if (focus) accept.focus();
}

export const consent = {
  refresh: (): void => render(),
  show: (): void => { open = true; render(true); },
};

export function initConsent(): void {
  subscribeConsent(() => { open = false; render(); });
}
