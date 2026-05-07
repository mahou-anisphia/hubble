import { EventEmitter } from "node:events";

const inFlight = new Set<Promise<void>>();
const emitter = new EventEmitter();
emitter.setMaxListeners(0);

export function registerRunner(p: Promise<void>): void {
  inFlight.add(p);
  void p.finally(() => inFlight.delete(p));
}

export function inFlightCount(): number {
  return inFlight.size;
}

export function emitJobDone(jobId: string): void {
  emitter.emit(`job:done:${jobId}`);
}

export function emitJobFailed(jobId: string, reason?: string): void {
  emitter.emit(`job:failed:${jobId}`, reason);
}

export function waitForJobTerminal(
  jobId: string,
  timeoutMs: number,
): Promise<"done" | "failed" | "timeout"> {
  return new Promise((resolve) => {
    let settled = false;
    const settle = (v: "done" | "failed" | "timeout") => {
      if (settled) return;
      settled = true;
      emitter.off(`job:done:${jobId}`, onDone);
      emitter.off(`job:failed:${jobId}`, onFailed);
      clearTimeout(timer);
      resolve(v);
    };
    const onDone = () => settle("done");
    const onFailed = () => settle("failed");
    const timer = setTimeout(() => settle("timeout"), timeoutMs);
    emitter.on(`job:done:${jobId}`, onDone);
    emitter.on(`job:failed:${jobId}`, onFailed);
  });
}
