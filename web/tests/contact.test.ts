import assert from "node:assert/strict";
import {readdirSync, readFileSync} from "node:fs";
import test from "node:test";
import {fileURLToPath} from "node:url";
import {join, relative} from "node:path";
import {SUPPORT_EMAIL} from "../src/contact.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
// Built from parts so that this file never contains the typo itself.
const typo = ["serv", "ant", ".com"].join("");

const walk = (dir: string): string[] => readdirSync(dir, {withFileTypes: true})
  .flatMap(entry => entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)]);

test("the shared contact address is the confirmed one", () => {
  assert.equal(SUPPORT_EMAIL, "support@servunt.com");
});

test("no source, script or page carries the mistyped contact domain", () => {
  const files = [
    ...["src", "api", "scripts", "public"].flatMap(dir => walk(join(root, dir))),
    ...readdirSync(root).filter(name => name.endsWith(".html")).map(name => join(root, name)),
  ];
  const wrong = files.filter(file => {
    const bytes = readFileSync(file);
    return !bytes.includes(0) && bytes.toString("utf8").toLowerCase().includes(typo); // NUL means binary
  }).map(file => relative(root, file));
  assert.deepEqual(wrong, [], `mistyped contact domain in: ${wrong.join(", ")}`);
});
