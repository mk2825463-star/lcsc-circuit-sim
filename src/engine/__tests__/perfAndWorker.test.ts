import { afterEach, describe, expect, it, vi } from 'vitest';
import { cloneTemplateDocument } from '../../data/templates';
import type { CircuitDocument } from '../../types/circuit';
import {
  createLinearSolverWorkspace,
  solveRealLinearSystem,
  solveRealLinearSystemInPlace,
} from '../matrix';
import {
  downsampleTransientSeries,
  solveDC,
  solveTransient,
} from '../solver';
import { LiveSimEngine } from '../liveStepper';
import { computeSimDocSignature } from '../../sim/simSignature';
import { packTransientResult, unpackTransientPayload } from '../../sim/workerProtocol';
import { ParamUndoController } from '../../sim/paramUndo';

afterEach(() => {
  vi.useRealTimers();
});

describe('Performance refactoring & worker protocol', () => {
  it('solveRealLinearSystemInPlace matches reference solver across repeated reuses', () => {
    const ws = createLinearSolverWorkspace();
    const cases: Array<{ A: number[][]; b: number[] }> = [
      {
        A: [
          [4, -1, 0],
          [-1, 4, -1],
          [0, -1, 4],
        ],
        b: [3, 2, 3],
      },
      {
        A: [
          [0, 2, 1, -1],
          [3, -1, 0, 2],
          [1, 1, -3, 1],
          [2, -2, 1, 5],
        ],
        b: [1, 4, -2, 7],
      },
      {
        A: [[5]],
        b: [12.5],
      },
    ];

    for (const c of cases) {
      const ref = solveRealLinearSystem(c.A, c.b);
      const got = solveRealLinearSystemInPlace(c.A, c.b, ws);
      expect(ref).not.toBeNull();
      expect(got).not.toBeNull();
      for (let i = 0; i < ref!.length; i++) {
        expect(got![i]).toBeCloseTo(ref![i], 10);
      }
    }

    // Singular matrix returns null cleanly
    expect(
      solveRealLinearSystemInPlace(
        [
          [1, 2],
          [2, 4],
        ],
        [3, 6],
        ws,
      ),
    ).toBeNull();
  });

  it('downsampleTransientSeries caps point count while preserving endpoints and peaks', () => {
    const n = 4000;
    const times = Array.from({ length: n }, (_, i) => i * 1e-6);
    const wave = times.map((t, i) => (i === 1234 ? 9.9 : i === 2789 ? -8.8 : Math.sin(2 * Math.PI * 1000 * t)));
    const ds = downsampleTransientSeries(times, [wave], 1200);
    expect(ds.times.length).toBeLessThanOrEqual(1200);
    expect(ds.times[0]).toBe(times[0]);
    expect(ds.times[ds.times.length - 1]).toBe(times[n - 1]);
    expect(Math.max(...ds.seriesList[0])).toBeCloseTo(9.9, 10);
    expect(Math.min(...ds.seriesList[0])).toBeCloseTo(-8.8, 10);
  });

  it('solveTransient caps rendered points via maxRenderPoints while preserving exact raw stats', () => {
    const doc = cloneTemplateDocument('rc-lowpass');
    const raw = solveTransient(doc, { tStop: 0.005, dt: 0.0000025, maxPoints: 2000, maxRenderPoints: 2000 });
    const capped = solveTransient(doc, { tStop: 0.005, dt: 0.0000025, maxPoints: 2000, maxRenderPoints: 1000 });
    expect(raw.ok).toBe(true);
    expect(capped.ok).toBe(true);
    expect(raw.times.length).toBeGreaterThan(1500);
    expect(capped.times.length).toBeLessThanOrEqual(1000);
    expect(capped.traces.length).toBe(raw.traces.length);
    for (let i = 0; i < raw.traces.length; i++) {
      expect(capped.traces[i].stats.max).toBeCloseTo(raw.traces[i].stats.max, 10);
      expect(capped.traces[i].stats.min).toBeCloseTo(raw.traces[i].stats.min, 10);
      expect(capped.traces[i].stats.vpp).toBeCloseTo(raw.traces[i].stats.vpp, 10);
      expect(capped.traces[i].rms!).toBeCloseTo(raw.traces[i].rms!, 10);
    }
  });

  it('packTransientResult / unpackTransientPayload round-trips Float64Array slab faithfully', () => {
    const doc = cloneTemplateDocument('rc-lowpass');
    const tran = solveTransient(doc, { tStop: 0.003, dt: 0.00001 });
    expect(tran.ok).toBe(true);

    const { payload, transfer } = packTransientResult(tran);
    expect(transfer.length).toBe(1);
    expect(transfer[0]).toBe(payload.slab);
    expect(payload.slab.byteLength).toBeGreaterThan(0);

    const unpacked = unpackTransientPayload(payload);
    expect(unpacked.ok).toBe(true);
    expect(Array.isArray(unpacked.times)).toBe(true);
    expect(unpacked.times.length).toBe(tran.times.length);
    expect(unpacked.times[10]).toBeCloseTo(tran.times[10], 12);
    expect(unpacked.traces.length).toBe(tran.traces.length);
    expect(unpacked.traces[0].values).toEqual(tran.traces[0].values);
    expect(unpacked.traces[0].stats).toEqual(tran.traces[0].stats);
    expect(unpacked.traces[0].rms).toBe(tran.traces[0].rms);
    expect((unpacked.currentTraces ?? []).length).toBe((tran.currentTraces ?? []).length);
    if ((tran.currentTraces ?? []).length > 0) {
      expect(unpacked.currentTraces![0].values).toEqual(tran.currentTraces![0].values);
    }
  });

  it('LiveSimEngine.step honors frame budget without producing NaN', () => {
    const doc: CircuitDocument = cloneTemplateDocument('rc-lowpass');
    const vac = doc.components.find((c) => c.type === 'vac');
    if (vac) vac.params.frequency = 15000;
    const engine = new LiveSimEngine();
    engine.syncDocument(doc, true);

    // Ultra-tight budget forces early exit after >= 1 substep
    const snap = engine.step(0.05, 1, 0);
    const stats = engine.getLastStepStats();
    expect(stats.substepsExecuted).toBeGreaterThanOrEqual(1);
    expect(stats.substepsExecuted).toBeLessThan(stats.substepsPlanned);
    expect(stats.budgetExceeded).toBe(true);
    expect(snap.dcSnapshot.ok).toBe(true);
    expect(Number.isFinite(snap.simTime)).toBe(true);
    for (const v of Object.values(snap.dcSnapshot.nodeVoltages)) {
      expect(Number.isFinite(v)).toBe(true);
    }
    expect(solveDC(doc).ok).toBe(true);
  });

  it('computeSimDocSignature ignores cosmetic label offsets and detects electrical edits', () => {
    const doc: CircuitDocument = cloneTemplateDocument('rc-lowpass');
    const sig0 = computeSimDocSignature(doc);
    const cosmetic: CircuitDocument = structuredClone(doc);
    cosmetic.components[0].labelOffset = { x: 25, y: -15 };
    cosmetic.components[0].designatorOffset = { x: 10, y: 12 };
    cosmetic.components[0].hideValue = true;
    cosmetic.name = 'Renamed';
    expect(computeSimDocSignature(cosmetic)).toBe(sig0);

    const electrical: CircuitDocument = structuredClone(doc);
    const r = electrical.components.find((c) => c.type === 'resistor')!;
    r.params.resistance = (r.params.resistance ?? 1000) * 2;
    expect(computeSimDocSignature(electrical)).not.toBe(sig0);
  });

  it('ParamUndoController flushes pending 800ms snapshot on undo/redo/commitEdit', () => {
    vi.useFakeTimers();
    const ctrl = new ParamUndoController<{ R1: number; R2: number }>({ R1: 1000, R2: 2000 }, 800);

    // Rapid edits on R1 coalesce into one pending undo step
    ctrl.updateParam('R1', { R1: 1500, R2: 2000 });
    expect(ctrl.canUndo).toBe(true);
    expect(ctrl.hasPendingParam).toBe(true);
    vi.advanceTimersByTime(300);
    ctrl.updateParam('R1', { R1: 2200, R2: 2000 });

    // Ctrl+Z within 800ms MUST flush pending snapshot and undo to 1000 (not skip!)
    const undone = ctrl.undo();
    expect(undone).toEqual({ R1: 1000, R2: 2000 });
    expect(ctrl.hasPendingParam).toBe(false);
    expect(ctrl.canRedo).toBe(true);

    // Re-editing R1 immediately after undo within 800ms creates a fresh undo step
    ctrl.updateParam('R1', { R1: 3300, R2: 2000 });
    expect(ctrl.canRedo).toBe(false);
    expect(ctrl.undo()).toEqual({ R1: 1000, R2: 2000 });

    // Editing R1 then R2 within 800ms flushes R1 before starting R2
    ctrl.updateParam('R1', { R1: 4700, R2: 2000 });
    vi.advanceTimersByTime(200);
    ctrl.updateParam('R2', { R1: 4700, R2: 5000 });
    expect(ctrl.undo()).toEqual({ R1: 4700, R2: 2000 });
    expect(ctrl.undo()).toEqual({ R1: 1000, R2: 2000 });

    // Waiting >800ms auto-commits pending snapshot
    ctrl.updateParam('R1', { R1: 6800, R2: 2000 });
    vi.advanceTimersByTime(850);
    expect(ctrl.hasPendingParam).toBe(false);
    expect(ctrl.canUndo).toBe(true);
    expect(ctrl.undo()).toEqual({ R1: 1000, R2: 2000 });

    ctrl.dispose();
  });
});
