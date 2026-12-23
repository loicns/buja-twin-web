/** One printed page. Built in the document itself, shown only when printing. */
import { h } from "../dom";
import { LABEL_EN, LABEL_FR } from "./ui-project";

export interface Sheet {
  title: string; sub: string; image: string; facts: string[][]; head: string[];
  objects: string[][]; objectHead: string[]; key: Element; notes: string[]; credit: string;
}
const table = (head: string[], rows: string[][]) => h("table", {}, h("thead", {}, h("tr", {}, ...head.map(x => h("th", {scope: "col"}, x)))),
  h("tbody", {}, ...rows.map(r => h("tr", {}, ...r.map((x, i) => i ? h("td", {}, x) : h("th", {scope: "row"}, x))))));
export async function printSheet(s: Sheet): Promise<void> {
  s.key.removeAttribute("id"); s.key.removeAttribute("class");
  document.getElementById("sheet")?.remove();
  const image = h("img", {src: s.image, alt: ""});
  const page = h("article", {id: "sheet"}, h("header", {}, h("b", {}, "Buja Flood Twin"), h("span", {}, LABEL_FR), h("span", {lang: "en"}, LABEL_EN)),
    h("h1", {}, s.title), h("p", {class: "sub"}, s.sub), image, h("p", {class: "key"}, s.key), table(s.head, s.facts), s.objects.length ? table(s.objectHead, s.objects) : null,
    h("ul", {}, ...s.notes.map(n => h("li", {}, n))), h("footer", {}, s.credit));
  document.body.append(page);
  await image.decode().catch(() => image.remove());
  const title = document.title;
  document.title = s.title;
  addEventListener("afterprint", () => { page.remove(); document.title = title; }, {once: true});
  window.print();
}
