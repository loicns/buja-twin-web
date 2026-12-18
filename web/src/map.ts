import type * as GeoJSON from "geojson";
import maplibregl, { type ExpressionSpecification, type FilterSpecification, type LayerSpecification, type MapGeoJSONFeature, type SourceSpecification } from "maplibre-gl";
import { PMTiles, Protocol } from "pmtiles";
import "maplibre-gl/dist/maplibre-gl.css";
import { configureCamera, flyBetween, instant, playTour } from "./camera";
import { BASEMAP_STYLE } from "./config";
import type { Release, ScenarioId, Zone } from "./data";
import { inPublished, isHeadline, scenarioOf, SCENARIO_IDS } from "./data";
import { AlphaClassSampler, ElevationSampler } from "./elevation";
import { LAYERS } from "./layers";
import { runById, runOf, shownRun, type Lab, type LabState } from "./lab";
import { tilesOf, type Screen, type ScreenState } from "./screen";
import type { AppState, View } from "./state";
import { coverageNotice } from "./ui/coverage";
import { depthBand, exposed } from "./place-model";

export type FeatureKind = "building" | "bridge" | "hex" | "zone";
export type Props = Record<string, number | string>;
export interface Pick { at: [number, number]; zone: Props | null; hex: Props | null; building: (Props & { id: number }) | null; bridge: Props | null;
  /** Africa screen: the Copernicus EMS mapping area under the point. */
  event?: Props | null;
  placeId?: string }
export interface Selection {
  at?: [number, number]; hex?: string | null; zone?: { id: number | null; name: string } | null; building?: number | null;
  /** The key-fact flag beside the pin (aria-hidden: the card and the announcement carry the same fact). */
  flag?: HTMLElement | null;
}

export interface MapApi {
  map: maplibregl.Map;
  /** Adds the data release once it has loaded; the basemap starts before it, so the two load in parallel. */
  attach(release: Release): void;
  apply(st: AppState): void;
  set3D(on: boolean, st: AppState): void;
  /** The on-map 3D / 2D switch was used. */
  onToggle3D(cb: (on: boolean) => void): void;
  view(): View;
  elevationAt(lng: number, lat: number): Promise<number | null>;
  onFeature(cb: (kind: FeatureKind, props: Props, at: maplibregl.LngLat) => void): void;
  /** A click or tap anywhere, with what lies under it (any layer, visible or not). */
  onPick(cb: (pick: Pick, keyboard: boolean) => void): void;
  /** What lies under a point; for keyboard use (Enter on the map picks its centre). */
  pickAt(at: [number, number]): Pick;
  /** Pin and highlights for an area insight; null clears them. */
  select(sel: Selection | null): void;
  /** The pin was clicked (closes the insight, as in Google and Apple Maps). */
  onPinClick(cb: () => void): void;
  /** The flag was clicked (brings the full card into view). */
  onFlagClick(cb: () => void): void;
  /** Drone shot on the real map: close beside the point, low and from the side, then up to a top view of the area. */
  flyOver(at: [number, number], threeD: boolean): void;
  /** Replace the flag's content (the scenario or the reading changed); the pin does not drop again. */
  setFlag(el: HTMLElement | null): void;
  /** Modelled depth class (0 = under 0.1 m, 1 to 5) per scenario at a point; null outside the model. The headline
   *  scenarios and, when given, the other ids asked for (each archive's header is read once, on first use). */
  depthAt(lng: number, lat: number, extra?: ScenarioId[]): Promise<Record<ScenarioId, number | null>>;
  /** Zoom from which each building is drawn (below it, the building fabric preview). */
  readonly buildingZoom: number;
  onCursor(cb: (at: maplibregl.LngLat | null) => void): void;
  onMoveEnd(cb: () => void): void;
  /** Frames a neighbourhood and outlines it, whatever layers are on. */
  focusZone(z: Zone): void;
  clearFocus(): void;
  onHome(cb: () => void): void;
  /** Back to the whole city. */
  home(): void;
  /** Space taken by overlays at the bottom (the mobile sheet), so framing centres on the visible map. */
  setBottomPadding(px: number): void;
  /** Adds the release's flood lab (its layers are made when lab mode first shows them). */
  attachLab(lab: Lab): void;
  /** Frames a lab focus: one of its neighbourhoods (outlined) or the whole lab area. */
  frameLab(ls: LabState): void;
  /** Updates the selected lab boundary without changing a shared camera view. */
  outlineLab(ls: LabState): void;
  /** Adds the release's Africa flood screen (its layers are made when the screen first shows them). */
  attachScreen(s: Screen): void;
  /** Frames the whole continent, flat. */
  frameAfrica(): void;
  /** The city marker shown on the Africa screen was clicked. */
  onCity(cb: () => void): void;
  /** Resolves when the visible flood tiles have drawn. */
  ready: Promise<void>;
  localize(t: (k: string) => string): void;
}

interface Options { state: AppState; reduceMotion: boolean; t: (k: string) => string;
  /** Slow device (opened in 2D): camera moves jump instead of flying. */
  lowEnd?: boolean }

/** The opening view: the whole city, slightly south-east of the domain centre (the lake fills the west). */
const HOME = { center: [29.35, -3.36] as [number, number], zoom: 12.3, width: 920 };
/** The opening 3D view: framed on the most affected cluster, around Buyenzi (the 19 hexagons with the most people in
 *  over 0.5 m of water; the same cluster in all three storms), with the lake on the left and the blocks in front. */
const START_3D = { center: [29.3575, -3.3660] as [number, number], zoom: 14.4, pitch: 60, bearing: -35 };
/** Building tiles are complete from z14 (tippecanoe drops about half at z13), so each building is drawn from 13.6,
 *  fading in by 14 while the fabric preview fades out. The opening 3D view is never below 14. */
const BUILDING_ZOOM = 13.6;
const BUILDINGS_3D_ZOOM = 14;
/** Phones get a gentler tilt: at 60 degrees the washed-out horizon took about a third of a narrow screen. */
const startPitch = (): number => ((document.getElementById("map")?.clientWidth ?? 1000) < 600 ? 50 : START_3D.pitch);
const start3DZoom = (): number => {
  const w = document.getElementById("map")?.clientWidth || HOME.width;
  return Math.min(14.6, Math.max(BUILDINGS_3D_ZOOM, START_3D.zoom + Math.log2(w / HOME.width)));
};
/** Same framing on any screen: 12.3 fits the city on a ~920 px map; a phone gets about 11. */
const homeZoom = (): number => {
  const w = document.getElementById("map")?.clientWidth || HOME.width;
  return Math.min(12.6, Math.max(10.8, HOME.zoom + Math.log2(w / HOME.width)));
};
const FADE_MS = 300;
const DRY = "#cfccc4"; // warm grey: reads as "not flooded", not as the lightest depth class
/** Layers whose features get a pointer cursor; a click anywhere opens the area insight. */
const CLICKABLE: [FeatureKind, string][] = [["bridge", "bridges"], ["building", "buildings-3d"], ["building", "buildings-flat"], ["hex", "hex-fill"], ["zone", "zones-fill"]];

export function createMap(o: Options): MapApi {
  const protocol = new Protocol();
  maplibregl.addProtocol("pmtiles", protocol.tile);
  const v = o.state.view;
  const map = new maplibregl.Map({
    container: "map",
    style: BASEMAP_STYLE,
    center: v ? [v.x, v.y] : o.state.threeD ? START_3D.center : HOME.center,
    zoom: v?.z ?? (o.state.threeD ? start3DZoom() : homeZoom()),
    pitch: v?.p ?? (o.state.threeD ? startPitch() : 0),
    bearing: v?.b ?? (o.state.threeD ? START_3D.bearing : 0),
    minZoom: 0,
    maxPitch: 75,
    attributionControl: false, // credits live in the collar bar and the limits dialog
    fadeDuration: o.reduceMotion ? 0 : 200,
    canvasContextAttributes: { antialias: false },
  });
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-left");
  let homeRequested = (): void => api.home();
  map.addControl(new HomeControl(() => homeRequested(), o.t), "top-left");
  const viewCtl = new ViewControl((on) => toggleCb(on), o.t, o.state.threeD);
  map.addControl(viewCtl, "top-right");
  map.addControl(new maplibregl.ScaleControl({ maxWidth: 110, unit: "metric" }), "bottom-left");
  map.getCanvas().setAttribute("aria-describedby", "summary"); // the text summary describes the picture
  map.keyboard.enable();
  if (new URLSearchParams(location.search).has("debug")) (window as unknown as { __map: maplibregl.Map }).__map = map;
  map.on("error", (ev) => console.error("map error:", (ev as { sourceId?: string }).sourceId ?? "", ev.error?.message ?? ev.error));

  let pickCb: (pick: Pick, keyboard: boolean) => void = () => {};
  let pinCb: () => void = () => {};
  let flagCb: () => void = () => {};
  let lastClick = { t: 0, x: 0, y: 0 };
  let cursorCb: Parameters<MapApi["onCursor"]>[0] = () => {};
  let moveCb: () => void = () => {};
  let toggleCb: (on: boolean) => void = () => {};
  let last: AppState = o.state;
  configureCamera({ lowEnd: o.lowEnd, flat: () => !last.threeD });
  let release: Release | null = null;
  let facilityView = "";
  const updateFacilities = (): void => {
    if (!release?.places.length || !styleReady) return;
    const view = [last.lab || last.africa ? "hidden" : "city", last.scenario, last.place, last.facilityCategory].join("|");
    if (view === facilityView) return;
    facilityView = view;
    const data: GeoJSON.FeatureCollection<GeoJSON.Point> = {
      type: "FeatureCollection",
      features: last.lab || last.africa ? [] : release.places
        .filter((p) => p.id === last.place || (exposed(p, last.scenario) &&
            (!last.facilityCategory || last.facilityCategory === p.category)))
        .map((p) => ({
          type: "Feature", id: p.id,
          geometry: { type: "Point", coordinates: p.at },
          properties: { id: p.id, name: p.name, band: depthBand(p.scenarios[last.scenario]) },
        })),
    };
    const source = map.getSource<maplibregl.GeoJSONSource>("facilities");
    if (source) { source.setData(data); return; }
    const colors = { yellow: "#f2cf43", orange: "#f28b32", red: "#c9362c", below: "#9da9af", none: "#687882" };
    for (const [band, color] of Object.entries(colors)) {
      const ctx = document.createElement("canvas").getContext("2d");
      if (!ctx) continue;
      ctx.canvas.width = ctx.canvas.height = 40;
      ctx.beginPath();
      if (band === "red") { ctx.moveTo(20, 4); ctx.lineTo(36, 34); ctx.lineTo(4, 34); ctx.closePath(); }
      else if (band === "orange") { ctx.moveTo(20, 3); ctx.lineTo(37, 20); ctx.lineTo(20, 37); ctx.lineTo(3, 20); ctx.closePath(); }
      else ctx.arc(20, 20, 15, 0, 2 * Math.PI);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = "#192b38";
      ctx.stroke();
      map.addImage(`facility-${band}`, ctx.getImageData(0, 0, 40, 40), { pixelRatio: 2 });
    }
    map.addSource("facilities", { type: "geojson", data });
    map.addLayer({
      id: "facilities", type: "symbol", source: "facilities",
      layout: {
        "icon-image": ["concat", "facility-", ["get", "band"]],
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
      },
    });
    map.addLayer({
      id: "facility-labels", type: "symbol", source: "facilities", minzoom: 11,
      layout: {
        "text-field": ["get", "name"], "text-size": 11, "text-anchor": "left", "text-offset": [1.1, 0],
        "text-font": ["Noto Sans Regular"], "text-max-width": 11,
      },
      paint: { "text-color": "#172631", "text-halo-color": "#fff", "text-halo-width": 1.8 },
    });
    map.on("mouseenter", "facilities", () => { map.getCanvas().style.cursor = "pointer"; });
    map.on("mouseleave", "facilities", () => { map.getCanvas().style.cursor = ""; });
  };
  let labData: Lab | null = null;
  let screenData: Screen | null = null;
  let cityCb: () => void = () => {};
  let showingAfrica = false;
  const notice = coverageNotice(map.getContainer(), () => { homeRequested(); map.getCanvas().focus(); }, o.t);
  // Reuse a single city marker for the world view and the Africa screening layer.
  const cityEl = document.createElement("button");
  cityEl.type = "button";
  cityEl.className = "city-mark";
  cityEl.addEventListener("click", (e) => { e.stopPropagation(); if (last.africa) cityCb(); else homeRequested(); });
  const cityMarker = new maplibregl.Marker({ element: cityEl, anchor: "left", offset: [-7, 0] }).setLngLat(HOME.center);
  let sampler: ElevationSampler | null = null;
  const depthSamplers: Partial<Record<ScenarioId, AlphaClassSampler>> = {};
  // one marker for the whole session: the pin (a navy square on a stem) and its key-fact flag; moved, never rebuilt
  let marker: maplibregl.Marker | null = null;
  const markEl = document.createElement("div");
  markEl.className = "pick-mark";
  markEl.setAttribute("aria-hidden", "true");
  const pinEl = document.createElement("div");
  pinEl.className = "pick-pin";
  pinEl.addEventListener("click", (e) => { e.stopPropagation(); pinCb(); });
  const flagEl = document.createElement("div");
  flagEl.className = "pick-flag";
  flagEl.addEventListener("click", (e) => { e.stopPropagation(); flagCb(); });
  markEl.append(pinEl, flagEl);
  /** The flag goes on the side away from the screen edge it is nearest, and hides when zoomed far out or while zooming. */
  const placeFlag = (): void => {
    if (!marker) return;
    const p = map.project(marker.getLngLat());
    const w = map.getContainer().clientWidth;
    markEl.classList.toggle("flag-left", p.x > w * 0.62);
    markEl.classList.toggle("flag-off", map.getZoom() < 12.5);
  };
  map.on("zoomstart", () => markEl.classList.add("flag-moving"));
  map.on("moveend", () => { markEl.classList.remove("flag-moving"); placeFlag(); });
  let selBuilding: number | null = null;
  let styleReady = false;
  let firstSymbol: string | undefined;
  let firstLine: string | undefined;
  let focus: Zone | null = null;
  let resolveReady: () => void = () => {};
  const ready = new Promise<void>((r) => { resolveReady = r; });
  const fadeTimers = new Map<string, number>();
  const pendingOut = new Set<string>();

  const depthStep = (id: ScenarioId): ExpressionSpecification => {
    const steps: (string | number)[] = [DRY];
    // headline storms: the building's own metres (d_s1..d_s3); a cell of the outlook matrix: its class digit in "k"
    // (0 dry, 1..5 the classes; pipelines/building_layer.py), at the scenario's kidx
    const kidx = isHeadline(id) ? undefined : scenarioOf(release!, id)?.kidx;
    if (kidx === undefined) {
      for (const c of release!.catalog.depth_classes) steps.push(c.min, c.colour);
      return ["step", ["coalesce", ["get", `d_${id}`], 0], ...steps] as unknown as ExpressionSpecification;
    }
    release!.catalog.depth_classes.forEach((c, i) => steps.push(i + 1, c.colour));
    const k: ExpressionSpecification = ["to-number", ["slice", ["coalesce", ["get", "k"], ""], kidx, kidx + 1], 0];
    return ["step", k, ...steps] as unknown as ExpressionSpecification;
  };
  /** The selected building turns amber (the accent of the "modelled" chip), whatever its depth. */
  const selectable = (colour: ExpressionSpecification): ExpressionSpecification =>
    ["case", ["boolean", ["feature-state", "sel"], false], "#dc9a4c", colour] as ExpressionSpecification;
  const focusFilter = (): FilterSpecification => (focus
    ? (focus.id !== null ? ["==", ["get", "id"], focus.id] : ["==", ["get", "name"], focus.name])
    : ["==", ["get", "id"], -1]) as FilterSpecification;

  // ---- sources and layers, created on first use: hidden layers cost nothing, not even the archive header ------------
  const url = (f: string): string => `${release!.base}/pmtiles/${f}`;
  const pm = (f: string): string => `pmtiles://${url(f)}`;
  const pmRel = (rel: string): string => `pmtiles://${release!.base}/${rel}`;
  const SOURCES: Record<string, () => SourceSpecification> = {
    "terrain": () => ({ type: "raster-dem", url: pm("terrain.pmtiles"), encoding: "terrarium", tileSize: 256 }),
    // a separate source for the hillshade avoids a MapLibre rendering warning; the 3D source asks for other zooms anyway
    "terrain-shade": () => ({ type: "raster-dem", url: pm("terrain.pmtiles"), encoding: "terrarium", tileSize: 256 }),
    "canopy": () => ({ type: "raster", url: pm("canopy.pmtiles"), tileSize: 256 }),
    "buildings": () => ({ type: "vector", url: pm("buildings.pmtiles") }),
    "hex": () => ({ type: "vector", url: pm("hex.pmtiles"), promoteId: { hex: "h3" } }),
    "zones": () => ({ type: "vector", url: pm("zones.pmtiles") }),
    "trees": () => ({ type: "vector", url: pm("trees.pmtiles") }),
    "context": () => ({ type: "vector", url: pm("context.pmtiles") }),
    // flood lab: buildings of the lab area with one depth-class digit per lab run, and a veil outside the lab area
    "labbldg": () => ({ type: "vector", url: pmRel(labData!.buildings.tiles) }),
    "labmask": () => ({ type: "geojson", data: labMask() }),
    // Africa screen: Copernicus EMS mapping areas (one polygon per area of interest)
    "africa_ems": () => ({ type: "vector", url: pmRel(screenData!.events.tiles) }),
  };
  const labMask = (): GeoJSON.Feature<GeoJSON.Polygon> => {
    const [w, s, e, n] = release!.catalog.bounds_4326, m = 1;
    const [bw, bs, be, bn] = labData!.box_4326;
    return { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [
      [[w - m, s - m], [e + m, s - m], [e + m, n + m], [w - m, n + m], [w - m, s - m]],
      [[bw, bs], [bw, bn], [be, bn], [be, bs], [bw, bs]]] } };
  };
  const isLabRaster = (id: string): boolean => /^lab(diff)?_/.test(id);
  /** One flood source and one building-fabric source per scenario, made when the scenario is first shown (28 from
   *  v20261202, so never all at once). */
  const sourceSpec = (id: string): SourceSpecification => {
    if (id === "africa_rp10" || id === "africa_rp100") return { type: "raster", url: pmRel(tilesOf(screenData!, id.slice(7) as "rp10" | "rp100")), tileSize: 256 };
    if (isLabRaster(id)) {
      const diff = id.startsWith("labdiff_");
      const run = runById(labData!, id.slice(diff ? 8 : 4));
      return { type: "raster", url: pmRel((diff ? run?.diff_tiles : run?.tiles)!), tileSize: 256 };
    } // lab_<run>, labdiff_<run>
    if (id.startsWith("flood_")) return { type: "raster", url: pm(`depth_${id.slice(6)}.pmtiles`), tileSize: 256 };
    if (id.startsWith("bprev_")) return { type: "raster", url: pmRel(release!.catalog.building_preview!.files[id.slice(6)]), tileSize: 256 };
    return SOURCES[id]();
  };
  const fade = { duration: o.reduceMotion ? 0 : FADE_MS, delay: 0 };
  const casing = (id: string, source: string, sourceLayer: string, width: ExpressionSpecification | number, opacity = 0.8): LayerSpecification =>
    ({ id, type: "line", source, "source-layer": sourceLayer, paint: { "line-color": "#ffffff", "line-width": width, "line-opacity": opacity } });
  /** Draw order, bottom to top. Each factory runs when its layer is first needed. */
  const ORDER: [string, () => LayerSpecification][] = [
    ["hillshade", () => ({ id: "hillshade", type: "hillshade", source: "terrain-shade",
      paint: { "hillshade-shadow-color": "#46576a", "hillshade-highlight-color": "#ffffff", "hillshade-exaggeration": 0.3 } })],
    ["canopy", () => ({ id: "canopy", type: "raster", source: "canopy", paint: { "raster-resampling": "nearest" } })],
    // Africa screen: JRC river-flood depth, one layer per return period shown so far, at this place in the order
    ["africa_*", () => ({ id: "africa_*", type: "raster", source: "africa_*", paint: { "raster-resampling": "nearest", "raster-opacity-transition": fade } })],
    // "flood_*" and "bprev_*" are slots: every scenario's layer is drawn at this place in the order
    ["flood_*", () => ({ id: "flood_*", type: "raster", source: "flood_*", paint: { "raster-resampling": "nearest", "raster-opacity-transition": fade } })],
    // flood lab: one layer per run shown so far (depth "lab_<run>" or change "labdiff_<run>"), at this place in the order
    ["lab_*", () => ({ id: "lab_*", type: "raster", source: "lab_*", paint: { "raster-resampling": "nearest", "raster-opacity-transition": fade } })],
    // rivers sit on the water: a white casing keeps them readable over the deepest class, which shares their blue
    ["rivers-casing", () => casing("rivers-casing", "context", "rivers", ["interpolate", ["linear"], ["zoom"], 10, 1.6, 15, 3.6], 0.7)],
    ["rivers", () => ({ id: "rivers", type: "line", source: "context", "source-layer": "rivers",
      paint: { "line-color": "#3866a6", "line-width": ["interpolate", ["linear"], ["zoom"], 10, 0.6, 15, 2] } })],
    ["ems-fill", () => ({ id: "ems-fill", type: "fill", source: "africa_ems", "source-layer": screenData!.events.layer, paint: { "fill-color": "#dc9a4c", "fill-opacity": 0.1 } })],
    ["ems-line", () => ({ id: "ems-line", type: "line", source: "africa_ems", "source-layer": screenData!.events.layer,
      paint: { "line-color": "#a65d1c", "line-width": ["interpolate", ["linear"], ["zoom"], 3, 0.8, 9, 1.6] } })],
    ["ems-sel", () => ({ id: "ems-sel", type: "line", source: "africa_ems", "source-layer": screenData!.events.layer, filter: ["==", ["get", "code"], ""],
      paint: { "line-color": "#071426", "line-width": 2.5 } })],
    // invisible hit layers: a click anywhere finds its neighbourhood and hexagon, whatever layers are switched on
    ["zones-hit", () => ({ id: "zones-hit", type: "fill", source: "zones", "source-layer": "zones", paint: { "fill-opacity": 0 } })],
    ["hex-hit", () => ({ id: "hex-hit", type: "fill", source: "hex", "source-layer": "hex", paint: { "fill-opacity": 0 } })],
    ["zones-fill", () => ({ id: "zones-fill", type: "fill", source: "zones", "source-layer": "zones", paint: { "fill-color": "#22416a", "fill-opacity": 0.03 } })],
    ["zones-casing", () => casing("zones-casing", "zones", "zones", 2.6)],
    ["zones-line", () => ({ id: "zones-line", type: "line", source: "zones", "source-layer": "zones",
      paint: { "line-color": "#22416a", "line-width": 1.2, "line-dasharray": [3, 2] } })],
    ["hex-fill", () => ({ id: "hex-fill", type: "fill", source: "hex", "source-layer": "hex", filter: [">", ["coalesce", ["get", "p_s2"], 0], 0],
      paint: { "fill-color": ["step", ["coalesce", ["get", "priority"], 0], "#f3d9b5", 0.5, "#e6ab62", 0.8, "#c8693a", 0.95, "#8f2f1f"] } })],
    ["hex-line", () => ({ id: "hex-line", type: "line", source: "hex", "source-layer": "hex", filter: [">", ["coalesce", ["get", "p_s2"], 0], 0],
      paint: { "line-color": "#7a2f1f", "line-width": 0.5, "line-opacity": 0.45 } })],
    ["lab-mask", () => ({ id: "lab-mask", type: "fill", source: "labmask", paint: { "fill-color": "#f6f6f3", "fill-opacity": 0.6 } })],
    ["lab-edge", () => ({ id: "lab-edge", type: "line", source: "labmask", paint: { "line-color": "#22416a", "line-width": 1.2, "line-dasharray": [4, 3] } })],
    // zoomed out: the building fabric (every footprint, rasterised), fading out as each building fades in
    ["bprev_*", () => ({ id: "bprev_*", type: "raster", source: "bprev_*", maxzoom: 14.2, paint: { "raster-resampling": "linear" } })],
    ["buildings-flat", () => ({ id: "buildings-flat", type: "fill", source: "buildings", "source-layer": "buildings", minzoom: BUILDING_ZOOM,
      paint: { "fill-color": selectable(depthStep(last.scenario)), "fill-outline-color": "rgba(15,27,43,0.18)" } })],
    // each building stands up over the first 0.4 zoom, as the fabric preview fades out
    ["buildings-3d", () => ({ id: "buildings-3d", type: "fill-extrusion", source: "buildings", "source-layer": "buildings", minzoom: BUILDING_ZOOM,
      paint: { "fill-extrusion-height": ["interpolate", ["linear"], ["zoom"], BUILDING_ZOOM, 0, 14, ["coalesce", ["get", "h"], 3]], "fill-extrusion-base": 0,
        "fill-extrusion-color": selectable(depthStep(last.scenario)) } })],
    ["labb-flat", () => ({ id: "labb-flat", type: "fill", source: "labbldg", "source-layer": "lab_buildings", minzoom: 13,
      paint: { "fill-color": DRY, "fill-outline-color": "rgba(15,27,43,0.18)" } })],
    ["labb-3d", () => ({ id: "labb-3d", type: "fill-extrusion", source: "labbldg", "source-layer": "lab_buildings", minzoom: 13,
      paint: { "fill-extrusion-height": ["interpolate", ["linear"], ["zoom"], 13, 0, 13.6, ["coalesce", ["get", "h"], 3]], "fill-extrusion-base": 0, "fill-extrusion-color": DRY } })],
    ["trees", () => ({ id: "trees", type: "circle", source: "trees", "source-layer": "trees", minzoom: 15,
      paint: {
        "circle-pitch-alignment": "map",
        "circle-radius": ["interpolate", ["exponential", 2], ["zoom"], 15, ["max", 1, ["*", ["coalesce", ["get", "d"], 4], 0.105]], 19, ["max", 2, ["*", ["coalesce", ["get", "d"], 4], 1.68]]],
        "circle-color": ["step", ["coalesce", ["get", "h"], 0], "#a9c09a", 5, "#6f9a68", 10, "#3e6b4b", 20, "#27492f"],
      } })],
    // selection: the clicked hexagon (white casing under a navy line), above the buildings so it reads in 3D too
    ["hex-sel-fill", () => ({ id: "hex-sel-fill", type: "fill", source: "hex", "source-layer": "hex", filter: ["==", ["get", "h3"], ""],
      paint: { "fill-color": "#071426", "fill-opacity": 0.1 } })],
    ["hex-sel-casing", () => ({ id: "hex-sel-casing", type: "line", source: "hex", "source-layer": "hex", filter: ["==", ["get", "h3"], ""],
      paint: { "line-color": "#ffffff", "line-width": 5, "line-opacity": 0.9 } })],
    ["hex-sel", () => ({ id: "hex-sel", type: "line", source: "hex", "source-layer": "hex", filter: ["==", ["get", "h3"], ""],
      paint: { "line-color": "#071426", "line-width": 2, "line-dasharray": [2, 1] } })],
    ["zone-focus-casing", () => ({ ...casing("zone-focus-casing", "zones", "zones", 6, 0.95), filter: focusFilter() } as LayerSpecification)],
    ["zone-focus", () => ({ id: "zone-focus", type: "line", source: "zones", "source-layer": "zones", filter: focusFilter(),
      paint: { "line-color": "#071426", "line-width": 2.5 } })],
    ["bridges", () => ({ id: "bridges", type: "circle", source: "context", "source-layer": "bridges",
      paint: { "circle-radius": 6, "circle-color": "#071426", "circle-stroke-color": "#ffffff", "circle-stroke-width": 2 } })],
  ];
  const ORDER_IDS = ORDER.map(([id]) => id);

  const ensureSource = (id: string): void => { if (!map.getSource(id)) map.addSource(id, sourceSpec(id)); };
  const slot = (id: string): string => (id.startsWith("flood_") ? "flood_*" : id.startsWith("bprev_") ? "bprev_*" : isLabRaster(id) ? "lab_*"
    : id.startsWith("africa_rp") ? "africa_*" : id);
  /** Layers already on the map that sit at a slot (one per scenario shown so far). */
  const inSlot = (sl: string): string[] => map.getStyle().layers.map((l) => l.id).filter((l) => slot(l) === sl && l !== sl);
  const ensure = (id: string): void => {
    if (map.getLayer(id)) return;
    const sl = slot(id);
    const spec = { ...ORDER.find(([k]) => k === sl)![1](), id } as LayerSpecification;
    if (sl !== id) (spec as { source: string }).source = id;
    ensureSource((spec as { source: string }).source);
    const i = ORDER_IDS.indexOf(sl);
    const above = ORDER_IDS.slice(i + 1).flatMap((k) => (k.endsWith("*") ? inSlot(k) : [k])).find((k) => map.getLayer(k));
    map.addLayer(spec, above ?? (id === "hillshade" ? firstLine : firstSymbol));
  };
  const visible = (id: string): boolean => !!map.getLayer(id) && map.getLayoutProperty(id, "visibility") !== "none";
  const show = (id: string, on: boolean): void => {
    if (on) { ensure(id); map.setLayoutProperty(id, "visibility", "visible"); }
    else if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", "none");
  };

  /**
   * Whether a source has drawn: tiles arrived, then none for a moment. Not isSourceLoaded(), areTilesLoaded() or
   * "idle": with 3D terrain a few edge tiles can stay "loading" for good, and the basemap's ne2_shaded source may never
   * report loaded, so those can stay false while the map looks complete.
   */
  const lastTile = new Map<string, number>();
  map.on("sourcedata", (e) => { if (e.sourceId && (e as { tile?: unknown }).tile) lastTile.set(e.sourceId, performance.now()); });
  const drawn = (id: string): boolean => { const at = lastTile.get(id); return at !== undefined && performance.now() - at > 400; };

  /** Cross-fade: the old scenario stays until the new one's tiles are in, then fades out. No blank flash on a switch. */
  let settleBy = 0;
  let settleStart = 0;
  const settleFloods = (): void => {
    if (!pendingOut.size) return;
    const cur = `flood_${last.scenario}`;
    if (!settleStart) settleStart = performance.now();
    const waited = performance.now() - settleStart;
    if (last.layers.flood.on && !last.lab && !last.africa && map.getSource(cur) && !drawn(cur) && waited < 3000) { // never two scenarios for long
      window.clearTimeout(settleBy);
      settleBy = window.setTimeout(settleFloods, 150);
      return;
    }
    settleStart = 0;
    window.clearTimeout(settleBy);
    for (const id of pendingOut) {
      map.setPaintProperty(id, "raster-opacity", 0);
      window.clearTimeout(fadeTimers.get(id));
      fadeTimers.set(id, window.setTimeout(() => { if (id !== `flood_${last.scenario}` || !last.layers.flood.on || last.lab || last.africa) show(id, false); }, fade.duration + 50));
    }
    pendingOut.clear();
  };

  const applyNow = (st: AppState): void => {
    const L = st.layers;
    const af = st.africa && screenData ? st.africa : null;
    const city = !af; // the Africa screen shows only its own layers: the city's cover a few pixels from that far out
    show("hillshade", city && L.terrain.on);
    show("canopy", city && L.canopy.on);
    const lab = st.lab && labData ? st.lab : null;
    for (const id of new Set([...inSlot("flood_*"), ...(lab || af ? [] : [`flood_${st.scenario}`])])) {
      const s = id.slice(6);
      if (L.flood.on && !lab && !af && st.scenario === s) {
        window.clearTimeout(fadeTimers.get(id));
        pendingOut.delete(id);
        show(id, true);
        map.setPaintProperty(id, "raster-opacity", L.flood.opacity);
      } else if (L.flood.on && visible(id)) pendingOut.add(id);
      else { pendingOut.delete(id); show(id, false); }
    }
    show("rivers-casing", city && L.rivers.on); show("rivers", city && L.rivers.on);
    for (const id of ["zones-fill", "zones-casing", "zones-line"]) show(id, city && L.zones.on);
    show("hex-fill", city && L.priority.on); show("hex-line", city && L.priority.on);
    const hasPreview = !!release?.catalog.building_preview;
    if (hasPreview) for (const id of new Set([...inSlot("bprev_*"), `bprev_${st.scenario}`])) show(id, city && L.buildings.on && !lab && id === `bprev_${st.scenario}`);
    show("buildings-flat", city && L.buildings.on && !lab && !st.threeD);
    show("buildings-3d", city && L.buildings.on && !lab && st.threeD);
    applyLab(lab, st);
    applyScreen(af, st);
    show("zones-hit", city); show("hex-hit", city);
    show("trees", city && L.trees.on);
    show("bridges", city && L.bridges.on);
    for (const l of LAYERS) {
      if (l.id === "flood" || l.id === "buildings") continue; // handled with their fades
      for (const t of l.opacity) if (map.getLayer(t.layer)) map.setPaintProperty(t.layer, t.prop, L[l.id].opacity * (t.scale ?? 1));
    }
    // buildings and their fabric preview hand over between 13.6 and 14.1 (the opacity slider scales both)
    const bo = L.buildings.opacity;
    const ramp = (a: number, b: number, from: number, to: number): ExpressionSpecification => ["interpolate", ["linear"], ["zoom"], a, from, b, to];
    if (map.getLayer(`bprev_${st.scenario}`)) map.setPaintProperty(`bprev_${st.scenario}`, "raster-opacity", ramp(13.7, 14.1, bo, 0));
    if (map.getLayer("buildings-flat")) {
      map.setPaintProperty("buildings-flat", "fill-color", selectable(depthStep(st.scenario)));
      map.setPaintProperty("buildings-flat", "fill-opacity", hasPreview ? ramp(BUILDING_ZOOM, 14, 0, bo) : bo);
    }
    if (map.getLayer("buildings-3d")) {
      map.setPaintProperty("buildings-3d", "fill-extrusion-color", selectable(depthStep(st.scenario)));
      map.setPaintProperty("buildings-3d", "fill-extrusion-opacity", bo);
    }
    syncTerrain();
    gestures(st.threeD && city);
    viewCtl.sync(st.threeD);
    settleFloods();
  };

  /** The lab layer a lab state shows: the change map, or the depth of the experiment or of its baseline. */
  const labLayer = (ls: LabState): string | null => {
    const run = runOf(labData!, ls.x, ls.storm);
    if (!run) return null;
    if (ls.cmp === "diff" && run.diff_tiles) return `labdiff_${run.id}`;
    return `lab_${shownRun(labData!, ls)!.id}`;
  };
  /** Lab buildings: their depth class in the shown run, or on the change map how many classes they gained or lost. */
  const labColour = (ls: LabState): ExpressionSpecification | string => {
    const run = runOf(labData!, ls.x, ls.storm);
    if (!run) return DRY;
    const k = (i: number): ExpressionSpecification => ["to-number", ["slice", ["coalesce", ["get", "k"], ""], i, i + 1], 0];
    const base = runById(labData!, run.vs);
    if (ls.cmp === "diff" && base) {
      const c = labData!.diff_classes.map((d) => d.colour); // drier strong, drier, wetter, wetter strong
      return ["step", ["-", k(run.kidx), k(base.kidx)], c[0], -1, c[1], 0, DRY, 1, c[2], 2, c[3]] as ExpressionSpecification;
    }
    const steps: (string | number)[] = [DRY];
    release!.catalog.depth_classes.forEach((c, i) => steps.push(i + 1, c.colour));
    return ["step", k(shownRun(labData!, ls)!.kidx), ...steps] as unknown as ExpressionSpecification;
  };
  const applyLab = (lab: LabState | null, st: AppState): void => {
    const L = st.layers;
    const want = lab && L.flood.on ? labLayer(lab) : null;
    for (const id of new Set([...inSlot("lab_*"), ...(want ? [want] : [])])) {
      window.clearTimeout(fadeTimers.get(id));
      if (id === want) { show(id, true); map.setPaintProperty(id, "raster-opacity", L.flood.opacity); }
      else if (visible(id)) { // the change between two lab maps cross-fades, like the storms
        map.setPaintProperty(id, "raster-opacity", 0);
        fadeTimers.set(id, window.setTimeout(() => { if (!last.lab || labLayer(last.lab) !== id) show(id, false); }, fade.duration + 50));
      }
    }
    const b = !!lab && L.buildings.on;
    show("labb-flat", b && !st.threeD);
    show("labb-3d", b && st.threeD);
    if (lab) {
      const colour = labColour(lab);
      if (map.getLayer("labb-flat")) { map.setPaintProperty("labb-flat", "fill-color", colour); map.setPaintProperty("labb-flat", "fill-opacity", L.buildings.opacity); }
      if (map.getLayer("labb-3d")) { map.setPaintProperty("labb-3d", "fill-extrusion-color", colour); map.setPaintProperty("labb-3d", "fill-extrusion-opacity", L.buildings.opacity); }
    }
    show("lab-mask", !!lab); show("lab-edge", !!lab);
    // a focus set before the style was ready (a shared lab link) gets its outline now
    show("zone-focus-casing", !!focus); show("zone-focus", !!focus);
    if (focus) {
      map.setFilter("zone-focus-casing", focusFilter()); map.setFilter("zone-focus", focusFilter());
    }
  };

  const outsideCity = (lng: number, lat: number): boolean => {
    if (!release || last.africa) return false;
    const [w, s, e, n] = release.catalog.bounds_4326;
    return lng < w || lng > e || lat < s || lat > n || !inPublished(release.catalog, lng, lat);
  };
  const syncTerrain = (): void => {
    if (!release || !styleReady) return;
    const center = map.getCenter().wrap();
    const enabled = last.threeD && !last.africa && map.getZoom() >= 8 && !outsideCity(center.lng, center.lat);
    if (enabled && !map.getTerrain()) {
      ensureSource("terrain");
      map.setTerrain({ source: "terrain", exaggeration: 1.3 });
    } else if (!enabled && map.getTerrain()) map.setTerrain(null);
  };
  const refreshCoverage = (): void => {
    if (!release) return;
    const center = map.getCenter().wrap();
    const distant = map.getZoom() < 8;
    notice.hidden = !!last.africa || (!distant && !outsideCity(center.lng, center.lat));
    if (last.africa || distant) {
      if (!cityEl.isConnected) cityMarker.addTo(map);
    } else cityMarker.remove();
    const label = last.africa ? o.t("africa_city_mark") : "Bujumbura";
    cityEl.textContent = label;
    cityEl.setAttribute("aria-label", o.t(last.africa ? "africa_city_mark_aria" : "coverage_return"));
  };
  const inspect = (at: [number, number], keyboard: boolean): void => {
    if (outsideCity(...at)) {
      notice.hidden = false;
      if (keyboard) notice.querySelector("button")?.focus();
      return;
    }
    pickCb(pickAt(at), keyboard);
  };
  const applyScreen = (af: ScreenState | null, st: AppState): void => {
    const want = af && st.layers.flood.on ? `africa_${af.rp}` : null;
    for (const id of new Set([...inSlot("africa_*"), ...(want ? [want] : [])])) {
      window.clearTimeout(fadeTimers.get(id));
      if (id === want) {
        // from far out every wet cell of the zoomed-out tiles reads as flooding: lighter until the rivers separate
        const o = Math.min(0.9, st.layers.flood.opacity);
        show(id, true);
        map.setPaintProperty(id, "raster-opacity", ["interpolate", ["linear"], ["zoom"], 3, o * 0.45, 6, o * 0.7, 8, o]);
      }
      else if (visible(id)) { // the two return periods cross-fade, like the storms
        map.setPaintProperty(id, "raster-opacity", 0);
        fadeTimers.set(id, window.setTimeout(() => { if (!last.africa || `africa_${last.africa.rp}` !== id) show(id, false); }, fade.duration + 50));
      }
    }
    const ems = !!af?.ems;
    show("ems-fill", ems); show("ems-line", ems); show("ems-sel", ems);
    if (map.getLayer("ems-sel")) map.setFilter("ems-sel", ["==", ["get", "code"], af?.ev ?? ""]);
    const leavingAfrica = showingAfrica && !af;
    showingAfrica = !!af;
    if (leavingAfrica) api.home();
    refreshCoverage();
  };

  /** In 2D, tilting and rotating by accident is the commonest touch mistake: switch those gestures off. */
  const gestures = (threeD: boolean): void => {
    if (threeD) { map.dragRotate.enable(); map.touchPitch.enable(); map.touchZoomRotate.enableRotation(); }
    else { map.dragRotate.disable(); map.touchPitch.disable(); map.touchZoomRotate.disableRotation(); }
  };

  const start = (): void => {
    if (!styleReady || !release) return;
    applyNow(last);
    const t0 = performance.now();
    const check = (): void => {
      // the lab and the Africa screen draw their own layers: nothing to wait for here
      const labOn = (!!last.lab && !!labData) || (!!last.africa && !!screenData);
      if (!last.layers.flood.on || labOn || drawn(`flood_${last.scenario}`) || performance.now() - t0 > 20000) {
        performance.mark("bft:flood-ready");
        resolveReady();
      } else window.setTimeout(check, 200);
    };
    check();
  };

  // "style.load", not "load": "load" waits for the basemap's first complete render, which held the flood tiles back by ~10 s.
  map.once("style.load", () => {
    performance.mark("bft:style-load");
    map.setProjection({ type: ["interpolate", ["linear"], ["zoom"], 5, "vertical-perspective", 7, "mercator"] });
    const style = map.getStyle().layers;
    firstSymbol = style.find((l) => l.type === "symbol")?.id;
    firstLine = style.find((l) => l.type === "line")?.id;
    for (const l of style) if (l.id.startsWith("building")) map.setLayoutProperty(l.id, "visibility", "none");
    styleReady = true;
    start();
    updateFacilities();
  });

  map.once("load", () => performance.mark("bft:first-render")); // timing marks: performance.getEntriesByType("mark")
  /** Everything under a point: the building, the hexagon and neighbourhood (from the invisible hit layers), a bridge. */
  const pickAt = (at: [number, number]): Pick => {
    const pt = map.project(at);
    const first = (layers: string[], pad = 0): MapGeoJSONFeature | undefined => {
      const ls = layers.filter(visible);
      if (!ls.length) return undefined;
      const box: [maplibregl.PointLike, maplibregl.PointLike] = [[pt.x - pad, pt.y - pad], [pt.x + pad, pt.y + pad]];
      return map.queryRenderedFeatures(pad ? box : pt, { layers: ls })[0];
    };
    const props = (f?: MapGeoJSONFeature): Props | null => (f ? (f.properties ?? {}) as Props : null);
    const facility = first(["facilities", "facility-labels"], 8);
    if (facility && facility.geometry.type === "Point") {
      const [lng, lat] = facility.geometry.coordinates;
      return { at: [lng, lat], zone: null, hex: null, building: null, bridge: null, placeId: String(facility.properties.id) };
    }
    const b = first(["buildings-3d", "buildings-flat"]);
    // on a tilted map a click on a roof unprojects to the ground behind it: read the building's own centre instead
    if (b && (b.geometry.type === "Polygon" || b.geometry.type === "MultiPolygon")) {
      const ring = (b.geometry.type === "Polygon" ? b.geometry.coordinates[0] : b.geometry.coordinates[0][0]) as number[][];
      const n = ring.length - 1 || 1;
      at = [ring.slice(0, n).reduce((a, c) => a + c[0], 0) / n, ring.slice(0, n).reduce((a, c) => a + c[1], 0) / n];
      const p2 = map.project(at);
      pt.x = p2.x; pt.y = p2.y;
    }
    return {
      at,
      building: b ? { ...(b.properties as Props), id: Number(b.id) } : null,
      hex: props(first(["hex-hit"])),
      zone: props(first(["zones-hit"])),
      bridge: props(first(["bridges"], 6)),
      event: props(first(["ems-fill"], 4)),
    };
  };
  map.on("click", (ev) => {
    // a double tap zooms: the second click of it must not re-open the card (MapLibre fires both clicks)
    const now = performance.now();
    const near = Math.hypot(ev.point.x - lastClick.x, ev.point.y - lastClick.y) < 12;
    if (near && now - lastClick.t < 300) return;
    lastClick = { t: now, x: ev.point.x, y: ev.point.y };
    inspect([ev.lngLat.lng, ev.lngLat.lat], false);
  });
  // keyboard: Enter on the focused map inspects its centre (the same insight as a click)
  map.getCanvas().addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    const c = map.getCenter();
    inspect([c.lng, c.lat], true);
  });
  for (const [, layer] of CLICKABLE) {
    map.on("mouseenter", layer, () => { map.getCanvas().style.cursor = "pointer"; });
    map.on("mouseleave", layer, () => { map.getCanvas().style.cursor = ""; });
  }
  map.on("mouseenter", "ems-fill", () => { map.getCanvas().style.cursor = "pointer"; });
  map.on("mouseleave", "ems-fill", () => { map.getCanvas().style.cursor = ""; });
  map.on("mousemove", (ev) => cursorCb(ev.lngLat));
  map.getCanvas().addEventListener("mouseleave", () => cursorCb(null));
  map.on("moveend", () => { refreshCoverage(); syncTerrain(); moveCb(); });

  const api: MapApi = {
    map,
    ready,
    attach(r) {
      performance.mark("bft:release");
      release = r;
      const terrainPm = new PMTiles(url("terrain.pmtiles"));
      protocol.add(terrainPm); // one header fetch serves the map and the elevation readout
      sampler = new ElevationSampler(terrainPm);
      start();
      updateFacilities();
    },
    attachLab(lab) {
      labData = lab;
      if (styleReady && release) applyNow(last);
    },
    attachScreen(s) {
      screenData = s;
      if (styleReady && release) applyNow(last);
    },
    frameAfrica() {
      if (!screenData) return;
      api.clearFocus();
      // fit the continent for a flat view by hand: cameraForBounds works at the current tilt, and from a tilted city view
      // a box this large has no finite answer (NaN centre)
      const [w, s, e, n] = screenData.bounds_4326;
      const merc = (lat: number): number => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2;
      const pad = map.getPadding(), box = map.getContainer();
      const W = box.clientWidth - (pad.left ?? 0) - (pad.right ?? 0) - 24, H = box.clientHeight - (pad.top ?? 0) - (pad.bottom ?? 0) - 24;
      const zoom = Math.max(1.5, Math.min(Math.log2(W / (512 * ((e - w) / 360))), Math.log2(H / (512 * (merc(s) - merc(n))))));
      const ym = (merc(s) + merc(n)) / 2;
      const lat = (Math.atan(Math.sinh(Math.PI * (1 - 2 * ym))) * 180) / Math.PI;
      void flyBetween(map, { center: [(w + e) / 2, lat], zoom }, { pitch: 0, bearing: 0, maxDuration: 2600 });
    },
    onCity: (cb) => { cityCb = cb; },
    outlineLab(ls) {
      const z = release?.zones.find((x) => x.id !== null && `z${x.id}` === ls.focus);
      focus = z ?? null;
      if (styleReady && release) applyNow(last);
    },
    frameLab(ls) {
      if (!labData || !release) return;
      const z = release.zones.find((x) => x.id !== null && `z${x.id}` === ls.focus);
      if (z) { api.focusZone(z); return; }
      api.clearFocus();
      const f = labData.focus.find((x) => x.key === ls.focus);
      void flyBetween(map, { bounds: f ? f.bbox_4326 : labData.box_4326 }, { padding: 40, maxZoom: 15.2 });
    },
    apply(st) {
      last = st;
      if (styleReady && release) applyNow(st);
      updateFacilities();
    },
    set3D(on, st) {
      api.apply({ ...st, threeD: on });
      viewCtl.sync(on);
      // 3D means houses: from far out, also come close enough for the buildings to stand up
      const zoom = on && map.getZoom() < BUILDINGS_3D_ZOOM ? start3DZoom() : undefined;
      const position = map.getCenter().wrap();
      const center = on && outsideCity(position.lng, position.lat) ? HOME.center : undefined;
      map.easeTo({ center, pitch: on ? startPitch() : 0, bearing: on ? START_3D.bearing : 0, zoom, duration: o.reduceMotion ? 0 : 900 });
    },
    onToggle3D: (cb) => { toggleCb = cb; },
    view() {
      const c = map.getCenter().wrap();
      return { z: map.getZoom(), x: c.lng, y: c.lat, b: map.getBearing(), p: map.getPitch() };
    },
    elevationAt: (lng, lat) => (sampler ? sampler.at(lng, lat) : Promise.resolve(null)),
    onFeature: () => {},
    onPick: (cb) => { pickCb = cb; },
    onPinClick: (cb) => { pinCb = cb; },
    onFlagClick: (cb) => { flagCb = cb; },
    flyOver(at, threeD) {
      // two keyframes: down beside the point, low and from the side, then up to a top view. Any touch stops it.
      if (instant()) { map.jumpTo({ center: at, zoom: 15.4, pitch: threeD ? 45 : 0 }); return; }
      const bearing = map.getBearing();
      playTour(map, [
        { center: at, zoom: 17.4, pitch: threeD ? 72 : 0, bearing, duration: 1600, fly: true, hold: 700 },
        { center: at, zoom: 15.2, pitch: 0, bearing, duration: 2600, easing: "out" },
      ]);
    },
    setFlag(el) {
      flagEl.replaceChildren(...(el ? [el] : []));
      markEl.classList.toggle("has-flag", !!el);
      placeFlag();
    },
    pickAt,
    buildingZoom: BUILDING_ZOOM,
    async depthAt(lng, lat, extra = []) {
      // the depth archives leave out tiles that are entirely dry: inside the model's bounds a missing tile means dry.
      // Outside Burundi the published depth is empty (the model's DR Congo bank is masked), which reads as dry here too.
      const [w, s, e, n] = release?.catalog.bounds_4326 ?? [0, 0, 0, 0];
      const inside = lng >= w && lng <= e && lat >= s && lat <= n && !!release && inPublished(release.catalog, lng, lat);
      const out = {} as Record<ScenarioId, number | null>;
      const ids = [...new Set([...SCENARIO_IDS, ...extra])].filter((id) => release && scenarioOf(release, id));
      await Promise.all(ids.map(async (sid) => {
        if (!depthSamplers[sid] && release) { // registered with the protocol, so the map and the point query share one header
          const depthPm = new PMTiles(url(`depth_${sid}.pmtiles`));
          protocol.add(depthPm);
          depthSamplers[sid] = new AlphaClassSampler(depthPm, [150, 175, 195, 215, 235], 14, release.catalog.depth_dry_alpha);
        }
        const k = inside && depthSamplers[sid] ? await depthSamplers[sid]!.at(lng, lat) : null;
        out[sid] = inside ? k ?? 0 : null;
      }));
      return out;
    },
    select(sel) {
      if (!sel?.at && marker) { marker.remove(); marker = null; }
      if (selBuilding !== null && map.getSource("buildings")) map.setFeatureState({ source: "buildings", sourceLayer: "buildings", id: selBuilding }, { sel: false });
      selBuilding = null;
      const h3 = sel?.hex ?? "";
      if (styleReady && release) {
        for (const id of ["hex-sel-fill", "hex-sel-casing", "hex-sel"]) { show(id, !!h3); if (map.getLayer(id)) map.setFilter(id, ["==", ["get", "h3"], h3]); }
      }
      focus = sel?.zone ? { ...sel.zone } as Zone : null;
      if (styleReady && release) {
        show("zone-focus-casing", !!focus); show("zone-focus", !!focus);
        if (map.getLayer("zone-focus")) { map.setFilter("zone-focus-casing", focusFilter()); map.setFilter("zone-focus", focusFilter()); }
      }
      if (sel?.building !== undefined && sel.building !== null && map.getSource("buildings")) {
        selBuilding = sel.building;
        map.setFeatureState({ source: "buildings", sourceLayer: "buildings", id: selBuilding }, { sel: true });
      }
      if (sel?.at) {
        // a selected building is its own marker (amber): then only the flag shows, on a short stem
        markEl.classList.toggle("pinless", selBuilding !== null);
        flagEl.replaceChildren(...(sel.flag ? [sel.flag] : []));
        markEl.classList.toggle("has-flag", !!sel.flag);
        if (!marker) marker = new maplibregl.Marker({ element: markEl, anchor: "bottom" }).setLngLat(sel.at).addTo(map);
        else marker.setLngLat(sel.at);
        marker.setOpacity("1", "0.35"); // see-through when 3D buildings hide the point
        markEl.classList.remove("dropped");
        void markEl.offsetWidth; // restart the drop
        markEl.classList.add("dropped");
        placeFlag();
      }
    },
    onCursor: (cb) => { cursorCb = cb; },
    onMoveEnd: (cb) => { moveCb = cb; },
    focusZone(z) {
      focus = z;
      if (styleReady && release) {
        show("zone-focus-casing", true); show("zone-focus", true);
        map.setFilter("zone-focus-casing", focusFilter()); map.setFilter("zone-focus", focusFilter());
      }
      // frames the box inside the map's padding (the phone sheet), keeping the current tilt and heading
      if (z.bbox) void flyBetween(map, { bounds: z.bbox }, { padding: 48, maxZoom: 15.2 });
    },
    clearFocus() {
      focus = null;
      if (map.getLayer("zone-focus")) { map.setFilter("zone-focus-casing", focusFilter()); map.setFilter("zone-focus", focusFilter()); }
    },
    onHome(cb) { homeRequested = cb; },
    home() {
      if (last.africa && screenData) { api.frameAfrica(); return; }
      api.clearFocus();
      void flyBetween(map, { center: HOME.center, zoom: homeZoom() }, { pitch: last.threeD ? 55 : 0, bearing: last.threeD ? START_3D.bearing : 0 });
    },
    setBottomPadding(px) { map.setPadding({ top: 0, left: 0, right: 0, bottom: px }); },
    localize(t) {
      const set = (sel: string, key: string): void => {
        const b = document.querySelector<HTMLElement>(sel);
        if (b) { b.setAttribute("aria-label", t(key)); b.title = t(key); }
      };
      set(".maplibregl-ctrl-zoom-in", "zoom_in");
      set(".maplibregl-ctrl-zoom-out", "zoom_out");
      set(".maplibregl-ctrl-compass", "reset_north");
      set(".ctrl-home", "home");
      viewCtl.localize(t);
      notice.localize(t);
      refreshCoverage();
      map.getCanvas().setAttribute("aria-label", t("map_label"));
    },
  };
  return api;
}

/** One button under the zoom controls: back to the whole city. */
class HomeControl implements maplibregl.IControl {
  private el?: HTMLElement;
  constructor(private readonly go: () => void, private readonly t: (k: string) => string) {}
  onAdd(): HTMLElement {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ctrl-home";
    b.setAttribute("aria-label", this.t("home"));
    b.title = this.t("home");
    b.innerHTML = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M2.5 7.5 8 3l5.5 4.5M4 6.5V13h3V9.5h2V13h3V6.5" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>';
    b.addEventListener("click", this.go);
    this.el = document.createElement("div");
    this.el.className = "maplibregl-ctrl maplibregl-ctrl-group";
    this.el.append(b);
    return this.el;
  }
  onRemove(): void { this.el?.remove(); }
}

/**
 * The 3D / 2D switch, on the map where people look for it (top right). Two toggle buttons; the pressed one is the
 * current view. Keyboard: Tab to it, Space or Enter.
 */
class ViewControl implements maplibregl.IControl {
  private el?: HTMLElement;
  private readonly buttons: HTMLButtonElement[] = [];
  constructor(private readonly choose: (on: boolean) => void, private t: (k: string) => string, private on: boolean) {}
  onAdd(): HTMLElement {
    this.el = document.createElement("div");
    this.el.className = "maplibregl-ctrl maplibregl-ctrl-group ctrl-view";
    this.el.setAttribute("role", "group");
    for (const three of [true, false]) {
      const b = document.createElement("button");
      b.type = "button";
      b.dataset.three = String(three);
      b.addEventListener("click", () => { if (three !== this.on) this.choose(three); });
      this.buttons.push(b);
      this.el.append(b);
    }
    this.localize(this.t);
    this.sync(this.on);
    return this.el;
  }
  sync(on: boolean): void {
    this.on = on;
    for (const b of this.buttons) b.setAttribute("aria-pressed", String((b.dataset.three === "true") === on));
  }
  localize(t: (k: string) => string): void {
    this.t = t;
    this.el?.setAttribute("aria-label", t("view_aria"));
    for (const b of this.buttons) {
      const three = b.dataset.three === "true";
      b.textContent = t(three ? "view_3d" : "view_2d");
      b.title = t(three ? "view_note_3d" : "view_note_2d");
    }
  }
  onRemove(): void { this.el?.remove(); }
}
