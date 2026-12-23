// Search over the documentation, in the browser. The index (search-fr.json, search-en.json) is written by scripts/docs.py.
export const fold = s => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’']/g, " ").toLowerCase();

/** Entries that hold every word typed, best first. Words match from their start: "mann" finds Manning. */
export function rank(rows, query, limit = 9) {
  const words = fold(query).match(/[\p{L}\p{N}]+/gu) ?? [];
  if (!words.length) return [];
  const tests = words.map(w => new RegExp(`(?<![\\p{L}\\p{N}])${w}`, "gu"));
  const found = [];
  rows.forEach((row, order) => {
    row.f ??= [fold(row.h), fold(row.p), fold(row.t)];
    let score = 0;
    for (const re of tests) {
      const [h, p, t] = row.f.map(s => (s.match(re) ?? []).length);
      if (!h && !p && !t) return;
      score += (h ? 12 : 0) + (p ? (row.h ? 2 : 14) : 0) + Math.min(t, 4);
    }
    if (row.f[0] === fold(query).trim() || (!row.h && row.f[1] === fold(query).trim())) score += 40;
    found.push({row, score, order});
  });
  return found.sort((a, b) => b.score - a.score || a.order - b.order).slice(0, limit).map(x => x.row);
}

/** A short passage around the first word found, split in [text, isMatch] pieces. */
export function passage(row, query, width = 120) {
  const words = fold(query).match(/[\p{L}\p{N}]+/gu) ?? [], text = row.t;
  // fold character by character, so that positions stay those of the text shown
  const plain = Array.from(text, c => fold(c).slice(0, 1) || " ").join(""), chars = Array.from(text);
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.join("|") || "$^"})`, "gu"), hits = [...plain.matchAll(re)].map(m => [m.index, m.index + m[0].length]);
  let from = Math.max(0, (hits[0]?.[0] ?? 0) - 40);
  while (from > 0 && chars[from - 1] !== " ") from--;
  let to = Math.min(chars.length, from + width);
  while (to < chars.length && chars[to] !== " ") to++;
  const out = [];
  let at = from;
  if (from) out.push(["… ", false]);
  for (const [a, b] of hits) if (a >= at && b <= to) { out.push([chars.slice(at, a).join(""), false], [chars.slice(a, b).join(""), true]); at = b; }
  out.push([chars.slice(at, to).join("") + (to < chars.length ? " …" : ""), false]);
  return out.filter(([s]) => s);
}
