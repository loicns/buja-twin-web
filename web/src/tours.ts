/**
 * Demo tours, for testing the camera module. Not in the interface yet: only a link with `?tour=north` (keyframes) or
 * `?tour=north-path` (a line to follow) plays one, loaded on demand. Add `&intro=0` to skip the first-visit cover.
 *
 * Centres are the middles of the release's neighbourhood boxes (v20261202). The path is a demo line joining them from
 * the hills to the lake, not a traced river: the "follow the water" tour will use a traced flow path instead.
 */
import { followPath, orbit, playTour, type Keyframe, type LngLat2, type Playback } from "./camera";
import type { Map as MlMap } from "maplibre-gl";

const BUTERERE: LngLat2 = [29.3436, -3.3327];
const MUTAKURA: LngLat2 = [29.3612, -3.3428];
const KINAMA: LngLat2 = [29.3783, -3.3301];
const CARAMA: LngLat2 = [29.3921, -3.3244];

/** Northern Bujumbura, looking north from over the centre, then east to west along the flood-prone north. */
export const NORTH_TOUR: Keyframe[] = [
  { center: [29.3640, -3.3480], zoom: 13.2, pitch: 55, bearing: -10, duration: 1800, hold: 600, fly: true },
  { center: BUTERERE, zoom: 14.6, pitch: 62, bearing: -30, duration: 2200, hold: 1200 },
  { center: MUTAKURA, zoom: 15.0, pitch: 60, bearing: 15, duration: 2400, hold: 1200 },
  { center: KINAMA, zoom: 15.0, pitch: 60, bearing: 45, duration: 2400, hold: 1200 },
  { center: CARAMA, zoom: 14.8, pitch: 62, bearing: 70, duration: 2200, hold: 1200 },
  { center: [29.3680, -3.3350], zoom: 13.6, pitch: 50, bearing: 20, duration: 2600 },
];

/** Demo line from Carama (east, uphill) down through Kinama and Mutakura to Buterere near the lake. */
export const NORTH_PATH: LngLat2[] = [CARAMA, [29.3850, -3.3270], KINAMA, [29.3700, -3.3370], MUTAKURA, [29.3520, -3.3390], BUTERERE];

/** Plays the tour named in the link; after the keyframe tour, the camera orbits until the user does something. */
export function playDemo(map: MlMap, name: string): Playback | null {
  if (name === "north") {
    const run = playTour(map, NORTH_TOUR);
    void run.done.then((ok) => { if (ok) orbit(map, { idleMs: 1500 }); });
    return run;
  }
  if (name === "north-path") return followPath(map, NORTH_PATH, { zoom: 15.2, pitch: 62, speed: 180, lookAhead: 500 });
  return null;
}
