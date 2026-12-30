import { useSyncExternalStore } from 'react';
import type { CircuitDocument, DCResult, ReadoutMode } from '../types/circuit';
import { LiveSimEngine, MAX_FRAME_BUDGET_MS, type LiveSimSnapshot } from '../engine/liveStepper';
import { computeSimDocSignature } from './simSignature';

export interface LiveRuntimeOptions {
  running: boolean;
  simSpeed: number;
  readoutMode: ReadoutMode;
  autoSweep: boolean;
  onAutoSweepStep?: () => void;
}

type Listener = () => void;

/**
 * External pub/sub store hosting LiveSimEngine and its requestAnimationFrame loop.
 * Decouples 30fps live waveform ticks and ~4Hz multimeter ticks from top-level App.tsx
 * state so TopToolbar, LcscLibraryPanel, and AiAssistantPanel never re-render per frame.
 */
export class LiveSimStore {
  private engine = new LiveSimEngine();
  private liveSnapshot: LiveSimSnapshot;
  private meterSnapshot: DCResult;
  private lastSimSig = '';

  private liveListeners = new Set<Listener>();
  private meterListeners = new Set<Listener>();

  private running = true;
  private simSpeed = 1;
  private readoutMode: ReadoutMode = 'stable';
  private autoSweep = false;
  private onAutoSweepStep?: () => void;

  private rafId: number | null = null;
  private lastTs = 0;
  private lastCommitTs = 0;
  private lastMeterTs = 0;

  constructor(initialDoc: CircuitDocument) {
    this.lastSimSig = computeSimDocSignature(initialDoc);
    this.liveSnapshot = this.engine.syncDocument(initialDoc, true);
    this.meterSnapshot = this.liveSnapshot.dcSnapshot;
  }

  subscribeLive = (listener: Listener): (() => void) => {
    this.liveListeners.add(listener);
    return () => {
      this.liveListeners.delete(listener);
    };
  };

  subscribeMeter = (listener: Listener): (() => void) => {
    this.meterListeners.add(listener);
    return () => {
      this.meterListeners.delete(listener);
    };
  };

  getLiveSnapshot = (): LiveSimSnapshot => this.liveSnapshot;
  getMeterSnapshot = (): DCResult => this.meterSnapshot;

  private emitLive() {
    for (const l of this.liveListeners) l();
  }

  private emitMeter() {
    for (const l of this.meterListeners) l();
  }

  syncDocument(doc: CircuitDocument, forceReset = false) {
    const sig = computeSimDocSignature(doc);
    if (!forceReset && sig === this.lastSimSig) {
      return;
    }
    this.lastSimSig = sig;
    const snap = this.engine.syncDocument(doc, forceReset);
    this.liveSnapshot = snap;
    this.meterSnapshot = snap.dcSnapshot;
    this.emitLive();
    this.emitMeter();
  }

  resetTime(doc: CircuitDocument) {
    this.lastSimSig = computeSimDocSignature(doc);
    const snap = this.engine.syncDocument(doc, true);
    this.liveSnapshot = snap;
    this.meterSnapshot = snap.dcSnapshot;
    this.emitLive();
    this.emitMeter();
  }

  setRuntimeOptions(opts: LiveRuntimeOptions) {
    const prevRunning = this.running;
    const prevMode = this.readoutMode;

    this.running = opts.running;
    this.simSpeed = opts.simSpeed;
    this.readoutMode = opts.readoutMode;
    this.autoSweep = opts.autoSweep;
    this.onAutoSweepStep = opts.onAutoSweepStep;

    if (prevMode !== opts.readoutMode || (prevRunning && !opts.running)) {
      this.meterSnapshot = this.liveSnapshot.dcSnapshot;
      this.emitMeter();
    }

    if (this.running) {
      this.startLoop();
    } else {
      this.stopLoop();
    }
  }

  startLoop() {
    if (this.rafId !== null || !this.running || typeof requestAnimationFrame === 'undefined') {
      return;
    }
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.lastTs = now;
    this.lastCommitTs = now;
    this.lastMeterTs = now;

    const tick = (ts: number) => {
      this.rafId = null;
      if (!this.running) return;
      const dtSec = Math.min(0.05, Math.max(0.001, (ts - this.lastTs) / 1000));
      this.lastTs = ts;
      const snap = this.engine.step(dtSec, this.simSpeed, MAX_FRAME_BUDGET_MS);
      this.liveSnapshot = snap;

      if (ts - this.lastCommitTs >= 32) {
        this.lastCommitTs = ts;
        this.emitLive();
        if (this.readoutMode === 'instant' || ts - this.lastMeterTs >= 250) {
          this.lastMeterTs = ts;
          this.meterSnapshot = snap.dcSnapshot;
          this.emitMeter();
        }
        if (this.autoSweep && this.onAutoSweepStep) {
          this.onAutoSweepStep();
        }
      }

      if (this.running) {
        this.rafId = requestAnimationFrame(tick);
      }
    };

    this.rafId = requestAnimationFrame(tick);
  }

  stopLoop() {
    if (this.rafId !== null && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }
}

const NOOP_SUBSCRIBE = () => () => {};
const RETURN_NULL = () => null;

export function useLiveSnapshot(store: LiveSimStore): LiveSimSnapshot {
  return useSyncExternalStore(store.subscribeLive, store.getLiveSnapshot, store.getLiveSnapshot);
}

export function useMeterSnapshot(store: LiveSimStore): DCResult {
  return useSyncExternalStore(store.subscribeMeter, store.getMeterSnapshot, store.getMeterSnapshot);
}

export function useOptionalLiveSnapshot(store?: LiveSimStore): LiveSimSnapshot | null {
  return useSyncExternalStore(
    store ? store.subscribeLive : NOOP_SUBSCRIBE,
    store ? store.getLiveSnapshot : RETURN_NULL,
    store ? store.getLiveSnapshot : RETURN_NULL,
  );
}

export function useOptionalMeterSnapshot(store?: LiveSimStore): DCResult | null {
  return useSyncExternalStore(
    store ? store.subscribeMeter : NOOP_SUBSCRIBE,
    store ? store.getMeterSnapshot : RETURN_NULL,
    store ? store.getMeterSnapshot : RETURN_NULL,
  );
}
