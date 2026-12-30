import type { ACResult, CircuitDocument, TransientResult } from '../types/circuit';
import { DEFAULT_MAX_RENDER_POINTS, solveAC, solveTransient } from '../engine/solver';
import {
  unpackTransientPayload,
  type TransientSolveOptions,
  type WorkerResponse,
} from './workerProtocol';

type JobKind = 'tran' | 'ac';

interface PendingJob<T> {
  reqId: number;
  doc: CircuitDocument;
  options?: TransientSolveOptions;
  onSuccess: (result: T) => void;
  onError?: (message: string) => void;
}

interface KindSlot<T> {
  latestReqId: number;
  inFlightReqId: number;
  inFlightCallback: {
    onSuccess: (result: T) => void;
    onError?: (message: string) => void;
  } | null;
  pendingJob: PendingJob<T> | null;
}

function createSlot<T>(): KindSlot<T> {
  return {
    latestReqId: 0,
    inFlightReqId: 0,
    inFlightCallback: null,
    pendingJob: null,
  };
}

/**
 * Singleton async client managing a dedicated Vite module Web Worker for batch
 * transient and AC solves. Coalesces rapid parameter edits into a single pending
 * job per analysis kind and discards stale replies by request ID.
 */
export class SimulationWorkerClient {
  private worker: Worker | null = null;
  private workerFailed = false;
  private tranSlot = createSlot<TransientResult>();
  private acSlot = createSlot<ACResult>();

  private ensureWorker(): Worker | null {
    if (this.worker) return this.worker;
    if (this.workerFailed || typeof Worker === 'undefined') return null;
    try {
      const w = new Worker(new URL('./simulation.worker.ts', import.meta.url), {
        type: 'module',
      });
      w.onmessage = (ev: MessageEvent<WorkerResponse>) => this.handleMessage(ev.data);
      w.onerror = () => {
        this.workerFailed = true;
        this.worker?.terminate();
        this.worker = null;
        this.flushSlotFallback('tran');
        this.flushSlotFallback('ac');
      };
      this.worker = w;
      return w;
    } catch {
      this.workerFailed = true;
      return null;
    }
  }

  private handleMessage(msg: WorkerResponse) {
    if (msg.kind === 'tran') {
      const slot = this.tranSlot;
      const cb = slot.inFlightCallback;
      const isCurrent = msg.reqId === slot.latestReqId;
      slot.inFlightReqId = 0;
      slot.inFlightCallback = null;
      if (isCurrent && cb) {
        cb.onSuccess(unpackTransientPayload(msg.payload));
      }
      this.dispatchNext('tran');
      return;
    }
    if (msg.kind === 'ac') {
      const slot = this.acSlot;
      const cb = slot.inFlightCallback;
      const isCurrent = msg.reqId === slot.latestReqId;
      slot.inFlightReqId = 0;
      slot.inFlightCallback = null;
      if (isCurrent && cb) {
        cb.onSuccess(msg.result);
      }
      this.dispatchNext('ac');
      return;
    }
    if (msg.kind === 'error') {
      const slot = msg.requestKind === 'tran' ? this.tranSlot : this.acSlot;
      const cb = slot.inFlightCallback;
      const isCurrent = msg.reqId === slot.latestReqId;
      slot.inFlightReqId = 0;
      slot.inFlightCallback = null;
      if (isCurrent && cb?.onError) {
        cb.onError(msg.message);
      }
      this.dispatchNext(msg.requestKind);
    }
  }

  private runFallback<T>(kind: JobKind, job: PendingJob<T>) {
    Promise.resolve().then(() => {
      const slot = (kind === 'tran' ? this.tranSlot : this.acSlot) as unknown as KindSlot<T>;
      if (job.reqId !== slot.latestReqId) {
        slot.inFlightReqId = 0;
        slot.inFlightCallback = null;
        this.dispatchNext(kind);
        return;
      }
      try {
        const res =
          kind === 'tran'
            ? (solveTransient(job.doc, {
                maxRenderPoints: DEFAULT_MAX_RENDER_POINTS,
                ...job.options,
              }) as unknown as T)
            : (solveAC(job.doc) as unknown as T);
        slot.inFlightReqId = 0;
        slot.inFlightCallback = null;
        if (job.reqId === slot.latestReqId) {
          job.onSuccess(res);
        }
      } catch (err) {
        slot.inFlightReqId = 0;
        slot.inFlightCallback = null;
        if (job.reqId === slot.latestReqId && job.onError) {
          job.onError(err instanceof Error ? err.message : String(err));
        }
      }
      this.dispatchNext(kind);
    });
  }

  private flushSlotFallback(kind: JobKind) {
    const slot = kind === 'tran' ? this.tranSlot : this.acSlot;
    slot.inFlightReqId = 0;
    slot.inFlightCallback = null;
    this.dispatchNext(kind);
  }

  private dispatchNext(kind: JobKind) {
    const slot = (kind === 'tran' ? this.tranSlot : this.acSlot) as KindSlot<unknown>;
    if (slot.inFlightReqId !== 0 || !slot.pendingJob) return;
    const job = slot.pendingJob;
    slot.pendingJob = null;
    if (job.reqId !== slot.latestReqId) {
      return;
    }

    slot.inFlightReqId = job.reqId;
    slot.inFlightCallback = {
      onSuccess: job.onSuccess,
      onError: job.onError,
    };

    const worker = this.ensureWorker();
    if (!worker) {
      this.runFallback(kind, job);
      return;
    }

    if (kind === 'tran') {
      worker.postMessage({
        kind: 'tran',
        reqId: job.reqId,
        doc: job.doc,
        options: job.options,
      });
    } else {
      worker.postMessage({
        kind: 'ac',
        reqId: job.reqId,
        doc: job.doc,
      });
    }
  }

  requestTransient(
    doc: CircuitDocument,
    onSuccess: (result: TransientResult) => void,
    options?: TransientSolveOptions,
    onError?: (message: string) => void,
  ): number {
    const reqId = ++this.tranSlot.latestReqId;
    this.tranSlot.pendingJob = { reqId, doc, options, onSuccess, onError };
    this.dispatchNext('tran');
    return reqId;
  }

  requestAC(
    doc: CircuitDocument,
    onSuccess: (result: ACResult) => void,
    onError?: (message: string) => void,
  ): number {
    const reqId = ++this.acSlot.latestReqId;
    this.acSlot.pendingJob = { reqId, doc, onSuccess, onError };
    this.dispatchNext('ac');
    return reqId;
  }

  cancel(kind: JobKind) {
    const slot = kind === 'tran' ? this.tranSlot : this.acSlot;
    slot.latestReqId += 1;
    slot.pendingJob = null;
  }

  dispose() {
    this.tranSlot.latestReqId += 1;
    this.tranSlot.pendingJob = null;
    this.tranSlot.inFlightCallback = null;
    this.acSlot.latestReqId += 1;
    this.acSlot.pendingJob = null;
    this.acSlot.inFlightCallback = null;
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }
}

let singletonClient: SimulationWorkerClient | null = null;

export function getSimulationWorkerClient(): SimulationWorkerClient {
  if (!singletonClient) {
    singletonClient = new SimulationWorkerClient();
  }
  return singletonClient;
}
