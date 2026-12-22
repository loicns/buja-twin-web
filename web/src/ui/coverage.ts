import { SUPPORT_EMAIL } from "../contact";
import { h } from "../dom";
import "./coverage.css";

/** A non-modal way back to the model after exploring the wider basemap. */
export function coverageNotice(host: HTMLElement, home: () => void, t: (key: string) => string) {
  const title = h("strong", { role: "status" });
  const message = h("span");
  const back = h("button", { type: "button" });
  const email = h("a", { href: `mailto:${SUPPORT_EMAIL}` }, SUPPORT_EMAIL);
  const region = h("section", { class: "map-coverage", hidden: true }, title, message, email, back);
  for (const event of ["click", "dblclick", "mousedown", "touchstart", "keydown"])
    region.addEventListener(event, (e) => e.stopPropagation());
  back.addEventListener("click", home);
  host.append(region);
  const localize = (tr: (key: string) => string): void => {
    title.textContent = tr("coverage_title");
    message.textContent = tr("coverage_contact");
    back.textContent = tr("coverage_return");
    region.setAttribute("aria-label", tr("coverage_title"));
  };
  localize(t);
  return Object.assign(region, { localize });
}
