import { useEffect, useMemo, useRef, useState } from 'react';
import type { ACResult, CircuitDocument, TransientResult } from '../types/circuit';
import { computeSimDocSignature } from './simSignature';
import { getSimulationWorkerClient } from './workerClient';

export interface BatchSimOptions {
  needTran: boolean;
  needAc: boolean;
  debounceMs?: number;
}

export interface BatchSimState {
  tranResult: TransientResult | null;
  acResult: ACResult | null;
  tranBusy: boolean;
  acBusy: boolean;
}

/**
 * Runs heavy batch transient & AC solves asynchronously inside the simulation Web Worker.
 * Automatically ignores cosmetic-only document changes, debounces rapid edits, and cancels
 * stale/unneeded jobs so the main thread never blocks during render or pointer interactions.
 */
export function useBatchSim(doc: CircuitDocument, opts: BatchSimOptions): BatchSimState {
  const { needTran, needAc, debounceMs = 50 } = opts;
  const simSig = useMemo(() => computeSimDocSignature(doc), [doc]);
  const docRef = useRef(doc);
  docRef.current = doc;

  const [tranResult, setTranResult] = useState<TransientResult | null>(null);
  const [acResult, setAcResult] = useState<ACResult | null>(null);
  const [tranBusy, setTranBusy] = useState(false);
  const [acBusy, setAcBusy] = useState(false);

  const lastTranSigRef = useRef<string>('');
  const lastAcSigRef = useRef<string>('');

  useEffect(() => {
    const client = getSimulationWorkerClient();
    if (!needTran) {
      client.cancel('tran');
      setTranBusy(false);
      return;
    }
    if (lastTranSigRef.current === simSig) {
      return;
    }

    let cancelled = false;
    setTranBusy(true);
    const timer = setTimeout(() => {
      if (cancelled) return;
      client.requestTransient(
        docRef.current,
        (res) => {
          if (cancelled) return;
          lastTranSigRef.current = simSig;
          setTranResult(res);
          setTranBusy(false);
        },
        undefined,
        (message) => {
          if (cancelled) return;
          setTranResult({
            ok: false,
            warnings: [],
            error: `瞬态计算失败：${message}`,
            times: [],
            traces: [],
          });
          setTranBusy(false);
        },
      );
    }, debounceMs);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      client.cancel('tran');
    };
  }, [needTran, simSig, debounceMs]);

  useEffect(() => {
    const client = getSimulationWorkerClient();
    if (!needAc) {
      client.cancel('ac');
      setAcBusy(false);
      return;
    }
    if (lastAcSigRef.current === simSig) {
      return;
    }

    let cancelled = false;
    setAcBusy(true);
    const timer = setTimeout(() => {
      if (cancelled) return;
      client.requestAC(
        docRef.current,
        (res) => {
          if (cancelled) return;
          lastAcSigRef.current = simSig;
          setAcResult(res);
          setAcBusy(false);
        },
        (message) => {
          if (cancelled) return;
          setAcResult({
            ok: false,
            warnings: [],
            error: `交流扫频计算失败：${message}`,
            frequencies: [],
            traces: [],
          });
          setAcBusy(false);
        },
      );
    }, debounceMs);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      client.cancel('ac');
    };
  }, [needAc, simSig, debounceMs]);

  return { tranResult, acResult, tranBusy, acBusy };
}
