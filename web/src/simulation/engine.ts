import type { Frame, Settings } from "./model";

export type { Frame, Settings } from "./model";
export { rainSchedule, editSettings } from "./model";

export interface Engine {
  start(s: Settings): void;
  pause(): void;
  resume(): void;
  dispose(): void;
  edit(s: Settings, fromMinute: number): void;
  restore(): void;
}

export type Command = (
  | {type: "start"; settings: Settings}
  | {type: "pause" | "resume" | "restore"}
  | {type: "edit"; settings: Settings; minute: number}
) & {base: string; generation: number; reference?:string};
export type Reply = {generation: number} & ({frame: Frame} | {error: string});

/** Construct only in desktop mode. Stale worker messages can never replace a newer run. */
export function createEngine(base: string, onFrame: (frame: Frame) => void, onError: (message: string) => void, reference="s2"): Engine {
  const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  let generation = 0;
  let disposed = false;
  worker.onmessage = ({ data }: MessageEvent<Reply>) => {
    if (disposed || generation !== data.generation) return;
    if ("error" in data) onError(data.error);
    else onFrame(data.frame);
  };
  worker.onerror = e => {
    if (!disposed) onError(e.message || "The desktop simulation worker could not start");
  };
  worker.onmessageerror = () => { if (!disposed) onError("Unreadable simulation frame"); };
  function send(command: Command): void {
    if (!disposed) worker.postMessage({...command,reference});
  }
  return {
    start: settings => send({type: "start", base, settings, generation: ++generation}),
    restore: () => send({type: "restore", base, generation: ++generation}),
    pause: () => send({type: "pause", base, generation}),
    resume: () => send({type: "resume", base, generation}),
    edit: (settings, minute) => send({type: "edit", base, settings, minute, generation: ++generation}),
    dispose: () => { disposed = true; worker.terminate(); },
  };
}
