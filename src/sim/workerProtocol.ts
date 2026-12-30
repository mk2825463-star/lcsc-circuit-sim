import type { ACResult, CircuitDocument, TransientResult, TransientTrace } from '../types/circuit';

export interface TransientSolveOptions {
  tStop?: number;
  dt?: number;
  maxPoints?: number;
  maxRenderPoints?: number;
}

export type WorkerRequest =
  | {
      kind: 'tran';
      reqId: number;
      doc: CircuitDocument;
      options?: TransientSolveOptions;
    }
  | {
      kind: 'ac';
      reqId: number;
      doc: CircuitDocument;
    };

export interface PackedTransientTraceMeta {
  name: string;
  color: string;
  nodeId: number;
  offset: number;
  length: number;
  stats: TransientTrace['stats'];
  unit?: 'V' | 'A';
  rms?: number;
}

export interface PackedTransientPayload {
  ok: boolean;
  warnings: string[];
  error?: string;
  timesOffset: number;
  timesLength: number;
  traces: PackedTransientTraceMeta[];
  currentTraces: PackedTransientTraceMeta[];
  slab: ArrayBuffer;
}

export type WorkerResponse =
  | {
      kind: 'tran';
      reqId: number;
      payload: PackedTransientPayload;
    }
  | {
      kind: 'ac';
      reqId: number;
      result: ACResult;
    }
  | {
      kind: 'error';
      reqId: number;
      requestKind: 'tran' | 'ac';
      message: string;
    };

/**
 * Packs a TransientResult into a single contiguous Float64Array slab suitable for
 * zero-copy Transferable postMessage from a Web Worker to the main thread.
 */
export function packTransientResult(res: TransientResult): {
  payload: PackedTransientPayload;
  transfer: Transferable[];
} {
  if (!res.ok) {
    const empty = new ArrayBuffer(0);
    return {
      payload: {
        ok: false,
        warnings: res.warnings,
        error: res.error,
        timesOffset: 0,
        timesLength: 0,
        traces: [],
        currentTraces: [],
        slab: empty,
      },
      transfer: [empty],
    };
  }

  const curTraces = res.currentTraces ?? [];
  let totalDoubles = res.times.length;
  for (let i = 0; i < res.traces.length; i++) {
    totalDoubles += res.traces[i].values.length;
  }
  for (let i = 0; i < curTraces.length; i++) {
    totalDoubles += curTraces[i].values.length;
  }

  const slab = new Float64Array(totalDoubles);
  let cursor = 0;

  const timesOffset = cursor;
  const timesLength = res.times.length;
  for (let i = 0; i < timesLength; i++) {
    slab[cursor++] = res.times[i];
  }

  const packTraceList = (list: TransientTrace[]): PackedTransientTraceMeta[] => {
    const out: PackedTransientTraceMeta[] = new Array(list.length);
    for (let i = 0; i < list.length; i++) {
      const tr = list[i];
      const offset = cursor;
      const len = tr.values.length;
      for (let j = 0; j < len; j++) {
        slab[cursor++] = tr.values[j];
      }
      out[i] = {
        name: tr.name,
        color: tr.color,
        nodeId: tr.nodeId,
        offset,
        length: len,
        stats: tr.stats,
        unit: tr.unit,
        rms: tr.rms,
      };
    }
    return out;
  };

  const traces = packTraceList(res.traces);
  const currentTraces = packTraceList(curTraces);

  return {
    payload: {
      ok: true,
      warnings: res.warnings,
      error: res.error,
      timesOffset,
      timesLength,
      traces,
      currentTraces,
      slab: slab.buffer,
    },
    transfer: [slab.buffer],
  };
}

function readNumberSlice(view: Float64Array, offset: number, length: number): number[] {
  const arr = new Array<number>(length);
  for (let i = 0; i < length; i++) {
    arr[i] = view[offset + i];
  }
  return arr;
}

/**
 * Unpacks a transferred Float64Array slab back into standard TransientResult arrays
 * so downstream SVG chart rendering (.map returning strings, etc.) stays 100% compatible.
 */
export function unpackTransientPayload(payload: PackedTransientPayload): TransientResult {
  if (!payload.ok) {
    return {
      ok: false,
      warnings: payload.warnings,
      error: payload.error,
      times: [],
      traces: [],
      currentTraces: [],
    };
  }

  const view = new Float64Array(payload.slab);
  const times = readNumberSlice(view, payload.timesOffset, payload.timesLength);
  const unpackList = (metas: PackedTransientTraceMeta[]): TransientTrace[] =>
    metas.map((m) => ({
      name: m.name,
      color: m.color,
      nodeId: m.nodeId,
      values: readNumberSlice(view, m.offset, m.length),
      stats: m.stats,
      unit: m.unit,
      rms: m.rms,
    }));

  return {
    ok: true,
    warnings: payload.warnings,
    error: payload.error,
    times,
    traces: unpackList(payload.traces),
    currentTraces: unpackList(payload.currentTraces),
  };
}
