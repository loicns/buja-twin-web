/** The 3D view of one zone. Knows nothing of projects or runs: it is given grids, objects and a time position. */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { N0, X0 } from "../city/sceneData";
import type { Design, Edit, ZoneData, ZoneFrame } from "./contract";
import { buildingMeshes, MARGIN, type Assets } from "./ui-assets";
import { area, toLine, inside, type Point } from "./ui-geo";
import { aroundMaterial, buildingMaterial, DESIGN, DESIGN_PALE, terrainMaterial, uniforms, waterMaterial } from "./ui-materials";
import { outline, shape, type Levels, type Shape } from "./ui-objects";
import { blank, packChange, packFrame, type Packed } from "./ui-water";

export type Layer = "trees" | "classes" | "flow" | "grid" | "buildings";
export type Water =
  | {kind: "none"}
  | {kind: "frames"; key: string; a: ZoneFrame; b: ZoneFrame; mix: number; ground: Float32Array}
  | {kind: "change"; key: string; a: [Float32Array, Float32Array]; b: [Float32Array, Float32Array]; mix: number; skip: Uint8Array /* cells of the design itself */};
export interface Hit {point: Point; cell: number; building?: number}
export interface Ghost {edit: Pick<Edit, "kind" | "points" | "width" | "size">; bad?: boolean; handles?: Point[]; active?: number}

export interface ZoneScene {
  readonly canvas: HTMLCanvasElement;
  readonly houses: Assets["houses"];
  ground(event: {clientX: number; clientY: number}): Point | null;
  pick(event: {clientX: number; clientY: number}): Hit | null;
  object(event: {clientX: number; clientY: number}, edits: Edit[]): string | null;
  /** Metres covered by one screen pixel at the centre of the view. */
  metresPerPixel(): number;
  screen(point: Point, lift?: number): {x: number; y: number; seen: boolean};
  /** `plan` draws outlines only: the view of the present situation. */
  setDesign(edits: Edit[], design: Design, selected: string | null, plan?: boolean): void;
  ghost(value: Ghost | null): void;
  marker(point: Point | null, tone?: "probe" | "rise"): void;
  water(value: Water): void;
  animate(on: boolean): void;
  layer(name: Layer, on: boolean): void;
  top(on: boolean): void;
  home(): void;
  zoom(factor: number): void;
  turn(yaw: number, tilt: number, north?: boolean): void;
  fly(point: Point, distance?: number): void;
  orbiting(on: boolean): void;
  onView(listener: (yaw: number, metresPerPixel: number) => void): void;
  snapshot(width: number, height: number): string;
  model(): THREE.Object3D;
  dispose(): void;
}
const HOUSE_WIDTH = 256, DATUM = 770, FOV = 42, FLAT_FOV = 3;

export async function createZoneScene(host: HTMLElement, data: ZoneData, assets: Assets, label: string, signal: AbortSignal): Promise<ZoneScene> {
  const {zone} = data, {nx, ny, cellM} = zone, n = nx * ny, size = nx * cellM, deepSize = ny * cellM;
  const left = zone.west - X0, topZ = N0 - zone.north;
  const renderer = new THREE.WebGLRenderer({antialias: true, powerPreference: "high-performance", preserveDrawingBuffer: false});
  const canvas = renderer.domElement;
  canvas.tabIndex = 0;
  canvas.setAttribute("aria-label", label);
  canvas.style.cssText = "width:100%;height:100%;display:block;touch-action:none";
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  const scene = new THREE.Scene(), stop = new AbortController();
  scene.background = new THREE.Color(0xc4d5dd);

  // Bed as computed, so that rivers and existing drains show. Bilinear between cell centres.
  const sample = (grid: (i: number) => number, x: number, z: number) => {
    const c = Math.min(nx - 1.001, Math.max(0, (x - left) / cellM - .5)), r = Math.min(ny - 1.001, Math.max(0, (z - topZ) / cellM - .5));
    const col = Math.floor(c), row = Math.floor(r), i = row * nx + col, fx = c - col, fz = r - row;
    return (grid(i) * (1 - fx) + grid(i + 1) * fx) * (1 - fz) + (grid(i + nx) * (1 - fx) + grid(i + nx + 1) * fx) * fz;
  };
  const bed = (x: number, z: number) => sample(i => data.ground[i], x, z) - DATUM;
  const natural = ([e, north]: Point) => sample(i => data.ground[i] + data.burn[i], e - X0, N0 - north) - DATUM;

  const shared = uniforms(nx, ny), ro = renderer.capabilities.getMaxAnisotropy();
  shared.zoneBox.value.set(left, topZ, size, deepSize);
  shared.span.value.set(assets.span.west - X0, N0 - assets.span.north, assets.span.size);
  const surface = new THREE.Texture(assets.surface as unknown as HTMLImageElement);
  surface.flipY = false; surface.generateMipmaps = true; surface.minFilter = THREE.LinearMipmapLinearFilter;
  surface.anisotropy = Math.min(8, ro); surface.needsUpdate = true;
  shared.surfaceMap.value = surface;
  const holes = document.createElement("canvas");
  holes.width = holes.height = 2048;
  const pen = holes.getContext("2d")!, hole = new THREE.CanvasTexture(holes);
  hole.generateMipmaps = false; hole.minFilter = THREE.LinearFilter;
  shared.hole.value = hole;

  // ---- Sun and sky
  const sunWay = new THREE.Vector3(-.52, .74, -.43).normalize();
  const sun = new THREE.DirectionalLight(0xfff1dc, 2.55), middle = new THREE.Vector3(left + size / 2, 20, topZ + deepSize / 2);
  sun.position.copy(middle).addScaledVector(sunWay, 2200);
  sun.target.position.copy(middle);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  const half = Math.hypot(size, deepSize) / 2 + 20;
  Object.assign(sun.shadow.camera, {left: -half, right: half, top: half, bottom: -half, near: 200, far: 4200});
  sun.shadow.normalBias = .9; sun.shadow.bias = -.0006; sun.shadow.radius = 2;
  scene.add(sun, sun.target, new THREE.HemisphereLight(0xdcecff, 0x9a8f78, 1.75));

  // ---- Ground, one vertex per cell centre: the shaders read the results by vertex number
  const cells = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    cells[i * 3] = left + (i % nx + .5) * cellM;
    cells[i * 3 + 1] = data.ground[i] - DATUM;
    cells[i * 3 + 2] = topZ + (Math.floor(i / nx) + .5) * cellM;
  }
  const faces = new Uint32Array((nx - 1) * (ny - 1) * 6);
  for (let r = 0, k = 0; r < ny - 1; r++) for (let c = 0; c < nx - 1; c++) {
    const i = r * nx + c;
    faces.set([i, i + nx, i + 1, i + 1, i + nx, i + nx + 1], k); k += 6;
  }
  const bedGeometry = new THREE.BufferGeometry();
  bedGeometry.setAttribute("position", new THREE.BufferAttribute(cells, 3));
  bedGeometry.setIndex(new THREE.BufferAttribute(faces, 1));
  bedGeometry.computeVertexNormals();
  const terrain = new THREE.Mesh(bedGeometry, terrainMaterial(shared, {nx}));
  terrain.receiveShadow = true;
  scene.add(terrain);

  const waterGeometry = new THREE.BufferGeometry();
  waterGeometry.setAttribute("position", bedGeometry.getAttribute("position"));
  waterGeometry.setIndex(bedGeometry.getIndex());
  const water = new THREE.Mesh(waterGeometry, waterMaterial(shared, nx, sunWay));
  water.frustumCulled = false; water.renderOrder = 2; water.visible = false;
  scene.add(water);

  // ---- Surroundings at 20 m, cut where the zone starts, and the edge of the zone
  const reach = size + 2 * MARGIN, steps = Math.round(reach / 25);
  const wide = new THREE.PlaneGeometry(reach, reach, steps, steps).rotateX(-Math.PI / 2).translate(middle.x, 0, middle.z);
  const at = wide.getAttribute("position"), index = wide.getIndex()!, kept: number[] = [];
  const zoneOut = (x: number, z: number) => Math.max(left - x, x - left - size, topZ - z, z - topZ - deepSize);
  for (let i = 0; i < at.count; i++) {
    const x = at.getX(i), z = at.getZ(i), out = zoneOut(x, z), far = assets.around.height(x, z);
    // Meet the 5 m ground along the edge
    at.setY(i, out < 60 ? THREE.MathUtils.lerp(bed(x, z), far, Math.max(0, out) / 60) - .05 : far);
  }
  for (let i = 0; i < index.count; i += 3) {
    const tri = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    if (tri.some(k => zoneOut(at.getX(k), at.getZ(k)) > -1)) kept.push(...tri);
  }
  wide.setIndex(kept);
  wide.computeVertexNormals();
  const around = new THREE.Mesh(wide, aroundMaterial(shared));
  around.renderOrder = -1;
  scene.add(around);
  const rim: number[] = [];
  for (const [a, b] of [[[0, 0], [1, 0]], [[1, 0], [1, 1]], [[1, 1], [0, 1]], [[0, 1], [0, 0]]]) for (let k = 0; k < 100; k++) for (const f of [k / 100, (k + 1) / 100]) {
    const x = left + 3 + (a[0] + (b[0] - a[0]) * f) * (size - 6), z = topZ + 3 + (a[1] + (b[1] - a[1]) * f) * (deepSize - 6);
    rim.push(x, bed(x, z) + .8, z);
  }
  const rimLine = outline(rim, new LineMaterial({color: 0x0a192d, linewidth: 2.2, transparent: true, opacity: .75}));
  scene.add(rimLine);

  // ---- City objects
  const roofs = {value: new THREE.DataTexture(new Float32Array(HOUSE_WIDTH * 2), HOUSE_WIDTH, 1, THREE.RGFormat, THREE.FloatType)};
  const stock = await buildingMeshes(assets, bed, buildingMaterial(shared, roofs, HOUSE_WIDTH), signal);
  const count = assets.houses.ids.length, rows = Math.max(1, Math.ceil(count / HOUSE_WIDTH));
  roofs.value.dispose();
  roofs.value = new THREE.DataTexture(new Float32Array(HOUSE_WIDTH * rows * 2), HOUSE_WIDTH, rows, THREE.RGFormat, THREE.FloatType);
  roofs.value.needsUpdate = true;
  if (stock) {
    for (const mesh of stock.roofs.children) { mesh.castShadow = true; mesh.receiveShadow = true; }
    scene.add(stock.roofs);
  }
  const crown = new THREE.IcosahedronGeometry(1, 1), leaf = new THREE.MeshLambertMaterial({flatShading: true});
  const total = assets.trees.length / 4, trees = new THREE.InstancedMesh(crown, leaf, Math.max(1, total));
  trees.count = total;
  const pose = new THREE.Matrix4(), spin = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), tint = new THREE.Color();
  for (let i = 0; i < total; i++) {
    const [x, z, h, d] = assets.trees.subarray(i * 4, i * 4 + 4), seed = (i * .75487766) % 1;
    const tall = Math.max(2.2, h), broad = Math.max(1.1, Math.min(d / 2, tall * .7));
    pose.compose(new THREE.Vector3(x, bed(x, z) + tall * .58, z), spin.setFromAxisAngle(up, seed * 6.28), new THREE.Vector3(broad, tall * .45, broad * (.85 + .3 * seed)));
    trees.setMatrixAt(i, pose);
    trees.setColorAt(i, tint.setRGB(.22 + .17 * seed, .38 + .14 * seed, .17 + .06 * seed, THREE.SRGBColorSpace));
  }
  trees.castShadow = true;
  trees.computeBoundingSphere();
  scene.add(trees);

  // ---- Designed objects
  const solid = new THREE.MeshLambertMaterial({color: DESIGN_PALE, flatShading: true, side: THREE.DoubleSide});
  const chosen = new THREE.MeshLambertMaterial({color: 0xffffff, emissive: 0x3d2a99, emissiveIntensity: .5, flatShading: true, side: THREE.DoubleSide});
  const dark = {
    road: new THREE.MeshLambertMaterial({color: 0x4a4d57, side: THREE.DoubleSide, flatShading: true}),
    cut: new THREE.MeshLambertMaterial({color: 0xb4aad6, side: THREE.DoubleSide, flatShading: true}),
  };
  const lineOf = (color: number, width: number, through = false) => new LineMaterial({color, linewidth: width, transparent: true, depthTest: !through, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2});
  const edge = lineOf(DESIGN, 2.2), edgeChosen = lineOf(0xffffff, 3.4), under = lineOf(DESIGN, 5.4), ghostLine = lineOf(DESIGN, 3, true), badLine = lineOf(0xd4350f, 3, true);
  const xray = lineOf(DESIGN, 1.6, true);
  xray.opacity = .5; // seen through buildings and trees
  const ghostSolid = new THREE.MeshLambertMaterial({color: 0xa794ff, transparent: true, opacity: .62, side: THREE.DoubleSide, flatShading: true, depthWrite: false});
  const design = new THREE.Group(), draft = new THREE.Group();
  scene.add(design, draft);
  const drop = (group: THREE.Group) => { group.traverse(o => { if (o instanceof THREE.Mesh) o.geometry.dispose(); }); group.clear(); };
  let holesDrawn = "";
  function cut(rings: Point[][]) {
    const key = JSON.stringify(rings);
    if (key === holesDrawn) return;
    holesDrawn = key;
    pen.fillStyle = "#000"; pen.fillRect(0, 0, 2048, 2048);
    pen.fillStyle = "#fff";
    for (const ring of rings) {
      pen.beginPath();
      ring.forEach(([e, north], i) => pen[i ? "lineTo" : "moveTo"]((e - zone.west) / size * 2048, (zone.north - north) / deepSize * 2048));
      pen.closePath(); pen.fill("nonzero");
    }
    hole.needsUpdate = true;
  }
  cut([]);
  function add(group: THREE.Group, s: Shape, id: string, kind: Edit["kind"], body: THREE.Material, darkBody: THREE.Material, line: LineMaterial, halo?: LineMaterial) {
    const parts: THREE.Mesh[] = [new THREE.Mesh(s.solid, body)];
    if (s.dark) parts.push(new THREE.Mesh(s.dark, darkBody));
    for (const m of parts) { m.userData.edit = id; m.castShadow = group === design && kind !== "drain" && kind !== "pond"; m.receiveShadow = true; group.add(m); }
    if (s.edges.length) {
      if (halo) { const wideLine = outline(s.edges, halo); wideLine.renderOrder = 5; group.add(wideLine); }
      group.add(outline(s.edges, line));
      if (group === design) { const seen = outline(s.edges, xray); seen.renderOrder = 4; group.add(seen); }
    }
  }

  // ---- Markers
  const handle = {geometry: new THREE.SphereGeometry(1, 16, 12), ring: new THREE.RingGeometry(.74, 1, 40)};
  const flatMaterial = (color: number, opacity = 1) => new THREE.MeshBasicMaterial({color, depthTest: false, depthWrite: false, transparent: true, opacity, side: THREE.DoubleSide});
  const dot = flatMaterial(0xffffff), dotOn = flatMaterial(DESIGN), halo = flatMaterial(DESIGN);
  const spot = new THREE.Group();
  for (const [color, inner, outer] of [[0x0c2032, .70, 1.16], [0xffffff, .79, 1.06], [0xffffff, 0, .14]]) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(inner, outer, 48), flatMaterial(color));
    ring.renderOrder = 10 + spot.children.length;
    spot.add(ring);
  }
  spot.visible = false;
  scene.add(spot);
  const sized: {mesh: THREE.Object3D; px: number}[] = [{mesh: spot, px: 13}];

  // ---- Camera
  const camera = new THREE.PerspectiveCamera(FOV, 1, 1, 9000), controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true; controls.dampingFactor = .16;
  controls.minPolarAngle = .05; controls.maxPolarAngle = 1.42; controls.screenSpacePanning = false;
  controls.zoomToCursor = true;
  let flat = false, frame = 0, moving = false, lastTime = 0, heard: ((yaw: number, m: number) => void) | undefined;
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const stretch = Math.tan(FOV * Math.PI / 360) / Math.tan(FLAT_FOV * Math.PI / 360);
  const perPixel = () => 2 * camera.position.distanceTo(controls.target) * Math.tan(camera.fov * Math.PI / 360) / Math.max(1, canvas.clientHeight);
  let flight: {from: THREE.Vector3; to: THREE.Vector3; eyeFrom: THREE.Vector3; eyeTo: THREE.Vector3; start: number} | undefined;

  function bounds() {
    // Keep the view over the zone and the camera above ground
    const t = controls.target, x = THREE.MathUtils.clamp(t.x, left - 100, left + size + 100), z = THREE.MathUtils.clamp(t.z, topZ - 100, topZ + deepSize + 100);
    const y = bed(x, z), move = new THREE.Vector3(x - t.x, y - t.y, z - t.z);
    if (move.lengthSq() > 1e-8) { t.add(move); camera.position.add(move); }
    if (!flat) {
      const eye = camera.position, floor = (zoneOut(eye.x, eye.z) < 0 ? bed(eye.x, eye.z) : assets.around.height(eye.x, eye.z)) + 6;
      if (eye.y < floor) eye.y = floor;
    }
    const d = camera.position.distanceTo(t);
    camera.near = flat ? Math.max(1, d - 400) : Math.max(.5, d / 60);
    camera.far = flat ? d + 400 : d * 2 + 6500;
    camera.updateProjectionMatrix();
    camera.lookAt(t);
  }
  function draw(now: number) {
    frame = 0;
    if (stop.signal.aborted || document.hidden) return;
    if (flight) {
      const k = Math.min(1, (now - flight.start) / 700), f = k * k * (3 - 2 * k);
      controls.target.lerpVectors(flight.from, flight.to, f);
      camera.position.lerpVectors(flight.eyeFrom, flight.eyeTo, f);
      if (k >= 1) flight = undefined;
    }
    const gliding = controls.update();
    bounds();
    if (moving && !still.matches) shared.timeS.value += Math.min(.1, lastTime ? (now - lastTime) / 1000 : 0);
    lastTime = now;
    camera.updateMatrixWorld();
    for (const {mesh, px} of sized) {
      const depth = -mesh.position.clone().applyMatrix4(camera.matrixWorldInverse).z;
      mesh.scale.setScalar(px * 2 * depth * Math.tan(camera.fov * Math.PI / 360) / Math.max(1, canvas.clientHeight));
      mesh.quaternion.copy(camera.quaternion);
    }
    renderer.render(scene, camera);
    heard?.(controls.getAzimuthalAngle(), perPixel());
    if (gliding || flight || (moving && !still.matches && water.visible)) request();
  }
  function request() { if (!frame && !stop.signal.aborted) frame = requestAnimationFrame(draw); }
  const shadows = () => { renderer.shadowMap.needsUpdate = true; request(); };
  function resize() {
    const w = Math.max(1, host.clientWidth), h = Math.max(1, host.clientHeight);
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    request();
  }
  controls.addEventListener("change", request);
  controls.addEventListener("start", () => { flight = undefined; });
  function limits() { controls.minDistance = 40 * (flat ? stretch : 1); controls.maxDistance = 3600 * (flat ? stretch : 1); }
  function place(x: number, z: number, distance: number, yaw: number, tilt: number, quick = false) {
    const to = new THREE.Vector3(x, bed(x, z), z), eyeTo = new THREE.Vector3().setFromSphericalCoords(distance, tilt, yaw).add(to);
    if (quick || still.matches) { flight = undefined; controls.target.copy(to); camera.position.copy(eyeTo); controls.update(); }
    else flight = {from: controls.target.clone(), to, eyeFrom: camera.position.clone(), eyeTo, start: performance.now()};
    request();
  }
  const mousePan = () => { controls.mouseButtons.LEFT = flat ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE; controls.mouseButtons.RIGHT = THREE.MOUSE.PAN; };
  function home(quick = false) {
    if (flat) place(middle.x, middle.z, size * 1.62 * stretch, 0, .0001, quick);
    else place(middle.x + 40, middle.z + 110, 2180, -.42, .84, quick);
  }
  limits(); mousePan();
  host.append(canvas);
  const watch = new ResizeObserver(resize);
  watch.observe(host);
  resize();
  home(true);

  // ---- From the screen to the ground: walk along the ray over the height grid
  const ray = new THREE.Raycaster();
  const aim = (e: {clientX: number; clientY: number}) => {
    const box = canvas.getBoundingClientRect();
    camera.updateMatrixWorld();
    ray.setFromCamera(new THREE.Vector2((e.clientX - box.left) / box.width * 2 - 1, 1 - (e.clientY - box.top) / box.height * 2), camera);
    return ray.ray;
  };
  function strike(e: {clientX: number; clientY: number}): THREE.Vector3 | null {
    const {origin, direction: d} = aim(e), high = 120, low = -20;
    let t0 = d.y ? Math.min((high - origin.y) / d.y, (low - origin.y) / d.y) : 0, t1 = d.y ? Math.max((high - origin.y) / d.y, (low - origin.y) / d.y) : 9000;
    t0 = Math.max(0, t0); t1 = Math.min(t1, t0 + 12000);
    const height = (x: number, z: number) => zoneOut(x, z) < 0 ? bed(x, z) : assets.around.height(x, z);
    const step = Math.max(.5, 3 / Math.max(.02, Math.hypot(d.x, d.z)));
    for (let t = t0, before = t0; t <= t1 + step; t += step) {
      const x = origin.x + d.x * t, z = origin.z + d.z * t;
      if (origin.y + d.y * t <= height(x, z)) {
        let a = before, b = t;
        for (let i = 0; i < 16; i++) { const m = (a + b) / 2; if (origin.y + d.y * m <= height(origin.x + d.x * m, origin.z + d.z * m)) b = m; else a = m; }
        return new THREE.Vector3(origin.x + d.x * b, origin.y + d.y * b, origin.z + d.z * b);
      }
      before = t;
    }
    return null;
  }
  const toPoint = (p: THREE.Vector3): Point => [p.x + X0, N0 - p.z];
  const cellOf = ([e, north]: Point) => {
    const c = Math.floor((e - zone.west) / cellM), r = Math.floor((zone.north - north) / cellM);
    return c < 0 || r < 0 || c >= nx || r >= ny ? -1 : r * nx + c;
  };

  // ---- Results
  let packed: {a: Packed; b: Packed} = {a: blank(n, count), b: blank(n, count)}, keyA = "", keyB = "";
  const upload = (which: "A" | "B", p: Packed) => {
    (shared["field" + which as "fieldA"].value.image as {data: Float32Array}).data = p.field;
    (shared["wet" + which as "wetA"].value.image as {data: Float32Array}).data = p.wet;
    shared["field" + which as "fieldA"].value.needsUpdate = shared["wet" + which as "wetA"].value.needsUpdate = true;
  };
  function show(w: Water) {
    if (w.kind === "none") {
      water.visible = false; shared.change.value = 0; keyA = keyB = "";
      packed.a.field.fill(0); packed.b.field.fill(0); packed.a.roofs.fill(0); packed.b.roofs.fill(0);
      upload("A", packed.a); upload("B", packed.b);
    } else {
      const nextA = w.kind + w.key + ":a" + (w.kind === "frames" ? w.a.minute : 0), nextB = w.kind + w.key + ":a" + (w.kind === "frames" ? w.b.minute : 1);
      const fill = (p: Packed, side: "a" | "b") => w.kind === "frames" ? packFrame(p, w[side], w.ground, nx, assets.houses) : packChange(p, w[side][0], w[side][1], data.mask, assets.houses, w.skip);
      let changed = false;
      if (nextA === keyB && nextA !== keyA) { packed = {a: packed.b, b: packed.a}; [keyA, keyB] = [keyB, keyA]; upload("A", packed.a); upload("B", packed.b); changed = true; }
      if (nextA !== keyA) { fill(packed.a, "a"); keyA = nextA; upload("A", packed.a); changed = true; }
      if (nextB !== keyB) { fill(packed.b, "b"); keyB = nextB; upload("B", packed.b); changed = true; }
      if (changed) {
        const out = roofs.value.image.data as Float32Array;
        for (let i = 0; i < count; i++) { out[i * 2] = packed.a.roofs[i]; out[i * 2 + 1] = packed.b.roofs[i]; }
        roofs.value.needsUpdate = true;
      }
      shared.mixT.value = w.mix; shared.change.value = Number(w.kind === "change");
      water.visible = w.kind === "frames";
      if (w.kind === "frames") return request();
    }
    if (w.kind === "none") for (let i = 0, out = roofs.value.image.data as Float32Array; i < out.length; i++) out[i] = 0;
    roofs.value.needsUpdate = true;
    request();
  }
  show({kind: "none"});

  function setDesign(edits: Edit[], built: Design, selected: string | null, plan = false) {
    drop(design);
    const changed = (i: number) => built.ground[i] - DATUM;
    const levels: Levels = {natural, bed: ([e, north]) => { const i = cellOf([e, north]); return i < 0 ? natural([e, north]) : changed(i); }};
    const rings: Point[][] = [];
    for (const e of edits) {
      const s = shape(e, levels);
      if (!s) continue;
      const on = e.id === selected;
      if (plan) {
        s.solid.dispose(); s.dark?.dispose();
        if (s.edges.length) design.add(outline(s.edges, on ? edgeChosen : edge));
        continue;
      }
      if (s.hole) rings.push(s.hole);
      add(design, s, e.id, e.kind, on ? chosen : solid, e.kind === "road" ? dark.road : dark.cut, on ? edgeChosen : edge, on ? under : undefined);
    }
    cut(rings);
    shadows();
  }

  const handles = new THREE.Group();
  scene.add(handles);
  function ghost(g: Ghost | null) {
    drop(draft);
    sized.length = 1;
    handles.clear();
    if (g) {
      if (g.edit.points.length > 1) {
        const s = shape(g.edit, {natural});
        if (s) {
          if (g.edit.kind === "drain" || g.edit.kind === "pond") { s.solid.dispose(); s.dark?.dispose(); s.dark = undefined; s.solid = new THREE.BufferGeometry(); }
          add(draft, s, "", g.edit.kind, ghostSolid, ghostSolid, g.bad ? badLine : ghostLine);
        }
        const path: number[] = [], p = g.edit.points as Point[], closed = g.edit.kind === "pond" || g.edit.kind === "building";
        const segments = closed && p.length > 2 ? [...p, p[0]] : p;
        for (let i = 1; i < segments.length; i++) for (const q of [segments[i - 1], segments[i]]) path.push(q[0] - X0, natural(q) + .3, N0 - q[1]);
        draft.add(outline(path, g.bad ? badLine : ghostLine));
      }
      (g.handles ?? []).forEach((p, i) => {
        const knob = new THREE.Group(), on = i === g.active;
        const back = new THREE.Mesh(handle.geometry, halo), front = new THREE.Mesh(handle.geometry, on ? dotOn : dot);
        front.scale.setScalar(on ? .55 : .66); back.renderOrder = 11; front.renderOrder = 12;
        knob.add(back, front);
        knob.position.set(p[0] - X0, natural(p) + .5, N0 - p[1]);
        handles.add(knob);
        sized.push({mesh: knob, px: on ? 9 : 7});
      });
    }
    request();
  }

  canvas.addEventListener("webglcontextrestored", shadows, {signal: stop.signal});
  document.addEventListener("visibilitychange", () => { lastTime = 0; request(); }, {signal: stop.signal});
  shadows();

  return {
    canvas, houses: assets.houses,
    ground: e => { const p = strike(e); return p && toPoint(p); },
    pick(e) {
      const p = strike(e);
      if (!p) return null;
      const point = toPoint(p);
      if (stock?.roofs.visible) {
        const hit = ray.intersectObjects(stock.roofs.children, false)[0];
        if (hit?.face && hit.distance < ray.ray.origin.distanceTo(p)) {
          const b = (hit.object as THREE.Mesh).geometry.getAttribute("building").getX(hit.face.a);
          const middle: Point = [stock.centers[b * 2] + X0, N0 - stock.centers[b * 2 + 1]];
          return {point: middle, cell: cellOf(middle), building: b};
        }
      }
      return {point, cell: cellOf(point)};
    },
    object(e, edits) {
      const p = strike(e), hit = (aim(e), ray.intersectObjects(design.children.filter(o => o.userData.edit), false)[0]);
      if (hit) return hit.object.userData.edit as string;
      if (!p) return null;
      const point = toPoint(p), near = 9 * perPixel();
      let best: string | null = null, limit = Infinity;
      for (const edit of edits) {
        const ring = edit.kind === "pond" || edit.kind === "building", d = ring && inside(point, edit.points) ? 0 : toLine(point, edit.points, ring);
        const slack = near + (ring || edit.kind === "wall" ? 0 : edit.width / 2);
        const rank = d + (ring ? Math.min(1, area(edit.points) * 1e-6) : 0);
        if (d <= slack && rank < limit) { limit = rank; best = edit.id; }
      }
      return best;
    },
    metresPerPixel: perPixel,
    screen(p, lift = 0) {
      const q = new THREE.Vector3(p[0] - X0, natural(p) + lift, N0 - p[1]).project(camera);
      return {x: (q.x + 1) / 2 * canvas.clientWidth, y: (1 - q.y) / 2 * canvas.clientHeight, seen: q.z < 1 && Math.abs(q.x) < 1 && Math.abs(q.y) < 1};
    },
    setDesign, ghost,
    marker(p, tone = "probe") {
      spot.visible = !!p;
      if (p) {
        spot.position.set(p[0] - X0, natural(p) + 1, N0 - p[1]);
        ((spot.children[1] as THREE.Mesh).material as THREE.MeshBasicMaterial).color.set(tone === "rise" ? 0xff8a3c : 0xffffff);
      }
      request();
    },
    water: show,
    animate(on) { moving = on; lastTime = 0; request(); },
    layer(name, on) {
      if (name === "trees") { trees.visible = on; shadows(); }
      else if (name === "buildings") { if (stock) stock.roofs.visible = on; shadows(); }
      else shared[name].value = Number(on);
      request();
    },
    top(on) {
      if (flat === on) return;
      const mpp = perPixel(), t = controls.target.clone();
      flat = on; limits(); mousePan();
      controls.enableRotate = !on;
      camera.fov = on ? FLAT_FOV : FOV;
      const d = mpp * Math.max(1, canvas.clientHeight) / 2 / Math.tan(camera.fov * Math.PI / 360);
      controls.minPolarAngle = on ? 0 : .05;
      place(t.x, t.z, THREE.MathUtils.clamp(d, controls.minDistance, controls.maxDistance), on ? 0 : -.42, on ? .0001 : .86, true);
    },
    home: () => home(),
    zoom(f) {
      const d = THREE.MathUtils.clamp(camera.position.distanceTo(controls.target) / f, controls.minDistance, controls.maxDistance);
      const eye = camera.position.clone().sub(controls.target).setLength(d).add(controls.target);
      flight = {from: controls.target.clone(), to: controls.target.clone(), eyeFrom: camera.position.clone(), eyeTo: eye, start: performance.now() - (still.matches ? 700 : 350)};
      request();
    },
    turn(yaw, tilt, north = false) {
      if (flat) return;
      const d = camera.position.distanceTo(controls.target);
      place(controls.target.x, controls.target.z, d, north ? 0 : controls.getAzimuthalAngle() + yaw, THREE.MathUtils.clamp(controls.getPolarAngle() + tilt, .05, 1.4), !north);
    },
    fly(p, distance = 380) {
      const d = distance * (flat ? stretch : 1), now = camera.position.distanceTo(controls.target);
      place(p[0] - X0, N0 - p[1], Math.min(d, now), flat ? 0 : controls.getAzimuthalAngle(), flat ? .0001 : Math.min(controls.getPolarAngle(), .95));
    },
    orbiting(on) { controls.enabled = on; },
    onView(listener) { heard = listener; request(); },
    snapshot(width, height) {
      const ratio = renderer.getPixelRatio(), w = canvas.clientWidth, h = canvas.clientHeight;
      renderer.setPixelRatio(1); renderer.setSize(width, height, false); camera.aspect = width / height; camera.updateProjectionMatrix();
      renderer.render(scene, camera);
      const url = canvas.toDataURL("image/jpeg", .9);
      renderer.setPixelRatio(ratio); renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
      renderer.render(scene, camera);
      return url;
    },
    model() {
      // Plain materials: the exported file must open anywhere. Origin at the centre of the zone, metres, Y up.
      const root = new THREE.Group(), plain = (color: number) => new THREE.MeshStandardMaterial({color, roughness: .9, side: THREE.DoubleSide});
      const part = (name: string, geometry: THREE.BufferGeometry, material: THREE.Material) => {
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", geometry.getAttribute("position").clone());
        if (geometry.getIndex()) g.setIndex(geometry.getIndex()!.clone());
        g.translate(-middle.x, 0, -middle.z);
        g.computeVertexNormals();
        const m = new THREE.Mesh(g, material);
        m.name = name;
        root.add(m);
      };
      part("ground", bedGeometry, plain(0xa9a07c));
      stock?.roofs.children.forEach((m, i) => part("buildings-" + i, (m as THREE.Mesh).geometry, plain(0xdedbd0)));
      const violet = plain(0xb8a9ff);
      design.children.forEach(m => { if (m.userData.edit) part("design-" + m.userData.edit, (m as THREE.Mesh).geometry, violet); });
      return root;
    },
    dispose() {
      stop.abort(); watch.disconnect(); cancelAnimationFrame(frame); controls.dispose();
      const materials = new Set<THREE.Material>();
      scene.traverse(o => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); for (const m of [o.material].flat() as THREE.Material[]) materials.add(m); } });
      materials.forEach(m => m.dispose());
      for (const u of Object.values(shared)) if (u.value instanceof THREE.Texture) u.value.dispose();
      roofs.value.dispose(); assets.surface.close(); renderer.dispose(); renderer.forceContextLoss(); canvas.remove();
    },
  };
}
