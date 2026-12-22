import { loadDomain } from "./domain";
import type { Command, Reply } from "./engine";
import { Solver, type ModelState } from "./model";
import { recover, save } from "./checkpoints";

let generation = 0;
let domain: ReturnType<typeof loadDomain> | undefined;
let solver: Solver | undefined;
let paused = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let domainKey = "";
let committed: ModelState | undefined;
let lastCheck = 0;
let checkpointMinute: number | undefined;
let unavailable = false;
let pending: Promise<void> = Promise.resolve();

function report(error: unknown): void {
  paused = true;
  const data: Reply = {generation, error: error instanceof Error ? error.message : "Simulation error"};
  self.postMessage(data);
}

function persist(): Promise<void> {
  if (!solver || unavailable) return pending;
  const target = solver;
  const id = generation;
  const time = lastCheck = target.state.t;
  const state = committed ?? structuredClone(target.state);
  const settings = target.settings;
  pending = pending.then(() => save(domainKey, settings, state)).then(() => {
    if (id === generation) checkpointMinute = time / 60;
  }).catch(() => { unavailable = true; });
  return pending;
}

function emit(includeGrid = false, recovered = false): void {
  if (!solver) return;
  const frame = solver.frame(includeGrid);
  frame.paused = paused || frame.done;
  frame.recovered = recovered;
  frame.checkpointMinute = checkpointMinute;
  frame.checkpointUnavailable = unavailable;
  const transferable: Transferable[] = [frame.depth.buffer];
  if (frame.u && frame.v) transferable.push(frame.u.buffer, frame.v.buffer);
  if (frame.resolution) transferable.push(frame.resolution.buffer);
  const data: Reply = {generation, frame};
  self.postMessage(data, {transfer: transferable});

}

function next(): void {
  if (!solver || paused || timer !== undefined || solver.state.t >= 129600) return;
  timer = setTimeout(() => {
    timer = undefined;
    if (!solver || paused) return;
    try {
      const start = performance.now();
      const target = (Math.floor(solver.state.t / 300) + 1) * 300;
      do {
        solver.advance();
      } while (solver.state.t < target && performance.now() - start < 36);
      const time = solver.state.t;
      if (time >= target) {
        committed = structuredClone(solver.state);
        if (time - lastCheck >= 1800 || time === 129600) void persist();
        emit();
      }
      next();
    } catch (e) { report(e); }
  }, 0);
}

async function handle(message: Command): Promise<void> {
  const {type} = message;
  // Only expose complete five-minute intervals. Drop tentative substeps on
  // pause/edit so all visible readings and their checkpoints refer to one time.
  if ((type === "pause" || type === "edit") && solver && committed && solver.state.t !== committed.t) {
    solver = new Solver(solver.domain, solver.settings, structuredClone(committed));
  }
  if (type === "pause") {
    paused = true;
    if (solver) {
      void persist();
      emit();
    }
    return;
  }
  if (type === "resume") {
    paused = false;
    emit();
    next();
    return;
  }
  clearTimeout(timer);
  timer = undefined;
  generation = message.generation;
  paused = type === "restore";
  checkpointMinute = undefined;
  lastCheck = 0;
  const active = solver;
  solver = undefined;
  if (!domain) domain = loadDomain(message.base).catch(error => { domain = undefined; throw error; });
  const loaded = await domain;
  if (generation !== message.generation) return;
  // Existing checkpoints predate scenario selection and belong to S2 only.
  const scope=message.reference && message.reference!=="s2"?message.reference+"|":"";
  domainKey = "local-inertial-v1|" + scope + message.base + "|" + loaded.key;
  if (type === "restore") {
    await pending;
    const snapshot = await recover(domainKey);
    if (generation !== message.generation) return;
    solver = new Solver(loaded.domain, snapshot.settings, snapshot.state);
    checkpointMinute = solver.state.t / 60;
    lastCheck = solver.state.t;
  } else if (type === "edit" && active) {
    solver = active.edit(message.settings, message.minute);
  } else if (type === "start" || type === "edit") {
    solver = new Solver(loaded.domain, message.settings);
  }
  committed = solver ? structuredClone(solver.state) : undefined;
  emit(true, type === "restore");
  next();
}

self.onmessage = (event: MessageEvent<Command>) => {
  const message = event.data;
  void handle(message).catch(error => { if (generation === message.generation) report(error); });
};
