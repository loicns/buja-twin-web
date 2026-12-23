import assert from "node:assert/strict";
import {existsSync, readFileSync} from "node:fs";
import test from "node:test";
import {fileURLToPath} from "node:url";
import {join} from "node:path";
// @ts-expect-error plain JavaScript, served as it is on the documentation pages
import {passage, rank} from "../public/docs/search.js";

const docs = fileURLToPath(new URL("../public/docs/", import.meta.url)), root = fileURLToPath(new URL("../../", import.meta.url));
const html = (path: string) => readFileSync(join(docs, path, "index.html"), "utf8");
const index = (lang: string) => JSON.parse(readFileSync(join(docs, `search-${lang}.json`), "utf8"));
const tree = (page: string) => page.slice(page.indexOf('<nav id="tree"'), page.indexOf("<main"));
const paths = (page: string) => [...tree(page).matchAll(/<a href="(\/docs\/[^"]*)"/g)].map(m => m[1]);

test("every page carries the same tree, marks itself in it, and leads to its twin in the other language", () => {
  for (const [base, other] of [["", "en/"], ["en/", ""]]) {
    const plan = paths(html(base));
    assert.equal(plan.length, 15);
    assert.equal(new Set(plan).size, 15);
    for (const url of plan) {
      const rest = url.replace(`/docs/${base}`, ""), page = html(base + rest);
      assert.deepEqual(paths(page), plan, url);
      assert.deepEqual([...tree(page).matchAll(/<a href="([^"]+)" aria-current="page"/g)].map(m => m[1]), [url]);
      assert.ok(page.includes(`hreflang="${other ? "en" : "fr"}" href="/docs/${other}${rest}"`), url);
      assert.equal((page.match(/<h1>/g) ?? []).length, 1, url);
    }
  }
});

test("previous and next walk through every page once, in the order of the tree", () => {
  for (const base of ["", "en/"]) {
    const plan = paths(html(base)), step = (url: string, rel: string) => html(url.replace("/docs/", "")).match(new RegExp(`rel="${rel}" href="([^"]+)"`))?.[1];
    plan.forEach((url, i) => {
      assert.equal(step(url, "prev"), plan[i - 1], url);
      assert.equal(step(url, "next"), plan[i + 1], url);
    });
  }
});

test("the tree lists every part of the page being read", () => {
  for (const base of ["", "en/"]) for (const url of paths(html(base))) {
    const page = html(url.replace("/docs/", "")), parts = [...page.matchAll(/<section id="([\w-]+)">\s*<h2>/g)].map(m => m[1]);
    assert.deepEqual([...tree(page).matchAll(/href="#([\w-]+)"/g)].map(m => m[1]), parts, url);
    assert.equal(new Set(parts).size, parts.length, url);
  }
});

test("links to parts of the former single page still have somewhere to go", () => {
  const nav = readFileSync(join(docs, "nav.js"), "utf8"), moved = nav.match(/const moved = (\{.*?\});/)![1];
  for (const [, id, to] of moved.matchAll(/(\w+): "([^"]+)"/g)) for (const base of ["", "en/"]) {
    const [path, anchor] = to.split("#");
    assert.ok(existsSync(join(docs, base, path, "index.html")), id);
    if (anchor) assert.ok(html(base + path).includes(`id="${anchor}"`), id);
  }
  assert.equal([...moved.matchAll(/\w+: "/g)].length, 8);
});

test("search finds the page a reader means, with or without accents", () => {
  const first = (lang: string, q: string) => rank(index(lang), q)[0]?.u;
  assert.equal(first("fr", "réproductibilite"), "/docs/method/reproducibility/");
  assert.equal(first("en", "architecture"), "/docs/en/architecture/");
  assert.equal(first("en", "figure 6"), "/docs/en/method/scenarios/#fig-6");
  assert.equal(first("fr", "équation 16"), "/docs/method/hydraulics/#eq-16");
  assert.ok(rank(index("en"), "manning").length > 1);
  assert.ok(rank(index("fr"), "caniveau").length > 1);
  assert.deepEqual(rank(index("en"), "zzzz"), []);
  assert.deepEqual(rank(index("en"), "  "), []);
});

test("search passages mark the word found and keep the text as written", () => {
  const row = {u: "", p: "", h: "", t: "Le débit de la Rusizi entre au nord ; l’été, le débit baisse."}, parts = passage(row, "debit");
  assert.equal(parts.map(([s]: [string]) => s).join(""), row.t);
  assert.deepEqual(parts.filter(([, hit]: [string, boolean]) => hit).map(([s]: [string]) => s), ["débit", "débit"]);
});

test("every search result leads to a page and a part that exist", () => {
  for (const lang of ["fr", "en"]) for (const {u, t} of index(lang)) {
    const [path, anchor] = u.replace("/docs/", "").split("#");
    assert.ok(!anchor || html(path).includes(`id="${anchor}"`), u);
    assert.ok(t.length > 0, u);
  }
});

test("the repository tree on the architecture page names real files", () => {
  const links = [...html("en/architecture").matchAll(/buja-twin-web\/tree\/main\/([^"]+)"/g)].map(m => m[1]);
  assert.ok(links.length > 15);
  for (const path of links) assert.ok(existsSync(join(root, path)), path);
});
