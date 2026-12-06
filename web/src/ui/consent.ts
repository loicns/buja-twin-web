import { h } from "../dom";
import { getConsent, setConsent, subscribeConsent } from "../analytics";
import { PRIVACY_URL } from "../config";
import { t } from "../i18n";

let box: HTMLElement | null = null;

/** Cookie notice: shown until a choice is stored; "Cookie settings" in the limits dialog brings it back. */
function render(): void {
  box?.remove();
  box = null;
  if (getConsent() !== "unset") return;
  const accept = h("button", { type: "button", class: "btn-primary" }, t("consent_accept"));
  const decline = h("button", { type: "button", class: "btn-secondary" }, t("consent_decline"));
  accept.addEventListener("click", () => setConsent("granted"));
  decline.addEventListener("click", () => setConsent("denied"));
  box = h("div", { class: "consent", role: "region", "aria-label": t("consent_label") },
    h("p", {}, t("consent_text"), " ", h("a", { href: PRIVACY_URL, target: "_blank", rel: "noopener" }, t("privacy"))), h("div", { class: "consent-actions" }, accept, decline));
  document.body.append(box);
}

export const consent = { refresh: render };

export function initConsent(): void {
  subscribeConsent(render);
  render();
}
