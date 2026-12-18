import type { Release } from "./data";
import { getLang } from "./i18n";

/**
 * The flood lab (from data releases with a "lab" section, pipelines/lab.py): SFINCS what-if runs for the northern
 * plain (Buterere, Mutakura, Kinama, Carama), each compared with a baseline run at the same storm. Modelled and
 * uncalibrated: the app compares changes, never presents them as a forecast.
 */
export * from "./lab-model";
import { parseLab, type Bi, type Lab } from "./lab-model";

/** The optional lab fails closed so invalid data cannot interrupt the main map. */
export async function loadLab(r: Release): Promise<Lab | null> {
  const file = r.catalog.lab?.file;
  if (!file) return null;
  try {
    const res = await fetch(`${r.base}/${file}`, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`${res.status} ${file}`);
    return parseLab(await res.json());
  } catch (err) {
    console.warn("lab:", err);
    return null;
  }
}

export const bi = (b: Bi | undefined): string => (b ? b[getLang()] : "");
export const variantName = (lab: Lab, v: string): string => (lab.variants[v] ? lab.variants[v][getLang()] : v);
