import type { Band } from "../ui/graphics";

/** The five published classes, including separate deep-water ranges sharing red. */
export const DEPTH_CLASSES: Band[] = [
  { min: 0.1, max: 0.5, colour: "#f2cf43" },
  { min: 0.5, max: 1.5, colour: "#f28b32" },
  { min: 1.5, max: 3, colour: "#c9362c" },
  { min: 3, max: 5, colour: "#c9362c" },
  { min: 5, max: null, colour: "#c9362c" },
];

/** Class zero is below the display threshold. It is distinct from missing data. */
export function depthClass(depth: number | null): number | null {
  if (depth === null || !Number.isFinite(depth) || depth < 0) return null;
  for (let i = DEPTH_CLASSES.length - 1; i >= 0; i--) {
    if (depth >= DEPTH_CLASSES[i].min) return i + 1;
  }
  return 0;
}
