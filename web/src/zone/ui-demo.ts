/** The prepared example of the first zone: a long wall that moves the water, then a short one on the other bank. */
import type { Edit } from "./contract";
import type { Point } from "./ui-geo";
import { t } from "../city/interface";

export const EXAMPLE_ZONE = "buyenzi-port";
const WEST = 760600, NORTH = 9628400;
// Cells [column, row]. The last three points keep the wall on the outer bank: it must not cross the river bed.
const CELLS = [[357, 106], [340, 115], [328, 124], [287, 133], [276, 142], [268, 151], [233, 160], [222, 169], [202, 178], [187, 187], [171, 196], [168, 205], [151, 214], [141, 215], [132, 218], [130, 232]];
// The Buyenzi bank, only where the river overflows towards the houses
const SHORT = [[222, 184], [210, 187], [199, 194], [187, 200], [177, 212], [168, 220]];
const place = (cells: number[][]) => cells.map(([c, r]): Point => [WEST + (c + .5) * 5, NORTH - (r + .5) * 5]);
export const secondIdea = (): Edit[] => [{id: "example-short", kind: "wall", name: t("Mur court, rive de Buyenzi", "Short wall, Buyenzi bank"), width: 0, size: 1.5, points: place(SHORT)}];
export function example(): {name: string; edits: Edit[]; storm: "s2"; minutes: number} {
  return {
    name: t("Exemple · mur le long de la Ntahangwa", "Example · wall along the Ntahangwa"), storm: "s2", minutes: 360,
    edits: [{id: "example-wall", kind: "wall", name: t("Mur de la rive nord-ouest", "North-west bank wall"), width: 0, size: 1.5,
      points: place(CELLS)}],
  };
}
