import { DEFAULT_MAX_RENDER_POINTS, solveAC, solveTransient } from '../engine/solver';
import {
  packTransientResult,
  type WorkerRequest,
  type WorkerResponse,
} from './workerProtocol';

// Minimal structural typing so tsconfig.json stays on DOM lib without WebWorker lib conflicts
const ctx = self as unknown as {
  onmessage: ((ev: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (msg: WorkerResponse, transfer?: Transferable[]) => void;
};

ctx.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data;
  try {
    if (req.kind === 'tran') {
      const res = solveTransient(req.doc, {
        maxRenderPoints: DEFAULT_MAX_RENDER_POINTS,
        ...req.options,
      });
      const { payload, transfer } = packTransientResult(res);
      ctx.postMessage({ kind: 'tran', reqId: req.reqId, payload }, transfer);
      return;
    }
    if (req.kind === 'ac') {
      const result = solveAC(req.doc);
      ctx.postMessage({ kind: 'ac', reqId: req.reqId, result });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    ctx.postMessage({
      kind: 'error',
      reqId: req.reqId,
      requestKind: req.kind,
      message,
    });
  }
};
